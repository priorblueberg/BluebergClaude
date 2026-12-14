/**
 * Carrega e calcula a carteira de Fundos de Investimentos (custodia, cotas da
 * CVM, motor FUNDO) uma vez por data de referencia.
 *
 * Espelha o useCarteiraRF: mesma forma de saida (linhas diarias por produto +
 * linhas consolidadas da carteira), para que a lamina Total consiga somar renda
 * fixa e fundos passando os dois pelo MESMO motor de carteira.
 */
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useDataReferencia } from "@/contexts/DataReferenciaContext";
import { calcularFundoDiario, fundoRowsToDailyRows } from "@/lib/fundoEngine";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { calcularCarteiraRendaFixa, CarteiraRFRow } from "@/lib/carteiraRendaFixaEngine";
import type { DailyRow } from "@/lib/rendaFixaEngine";
import type { CdiRecord } from "@/lib/cdiCalculations";
import type { ProductListItem, CarteiraInfo } from "@/hooks/useCarteiraRF";
import { ateAData } from "@/lib/janelaDaCarteira";
import { metricasDoProdutoNaJanela } from "@/lib/janelaDoProduto";
import { fundoSemCotaDesde } from "@/lib/alertaDeFundo";
import { dadosDaPosicao, ultimoAte } from "@/lib/detalheDaPosicao";
import {
  dataGlobalEfetiva, encerramentoDoFundoPeloSaldo, fimDoProduto, linguetaDoFim, periodoDaCarteira, ultimaDataAte,
  type PeriodoDaCarteira,
} from "@/lib/periodo";

interface FundoCustodia {
  id: string;
  codigo_custodia: string;
  nome: string | null;
  fundo_id: string;
  data_inicio: string;
  data_calculo: string | null;
  resgate_total: string | null;
  valor_investido: number;
  categoria_nome: string;
  produto_nome: string;
  instituicao_nome: string;
  instituicao_id: string | null;
  fundo: {
    nome_curto: string | null;
    cnpj_classe: string | null;
    benchmark: string | null;
    dias_cotizacao_aplicacao: number | null;
    dias_cotizacao_resgate: number | null;
  } | null;
}

interface CacheDaCarteira {
  carteiraInfo: CarteiraInfo | null;
  carteiraRows: CarteiraRFRow[];
  allProductRows: DailyRow[][];
  productList: ProductListItem[];
  cdiRecords: CdiRecord[];
  calendario: { data: string; dia_util: boolean }[];
  periodo: PeriodoDaCarteira | null;
}

/**
 * Cache POR CARTEIRA (Daniel, 14/12/2026). Antes era uma variavel so, o que bastava enquanto
 * este hook servia apenas aos Fundos de Investimentos. Com a Previdencia usando o mesmo motor,
 * duas carteiras passam por aqui e uma sobrescreveria a outra.
 */
const _cacheVersao = new Map<string, number>();
const _cache = new Map<string, CacheDaCarteira>();

/**
 * Carteira calculada pelo motor FUNDO (cota x quantidade). Serve tanto os Fundos de
 * Investimentos quanto a Previdencia: a lamina e a mesma, muda so a categoria das posicoes
 * (Daniel, 14/12/2026).
 *
 * O nome da carteira em `controle_de_carteiras` e o nome da categoria em `custodia` sao o
 * mesmo texto; e por ele que as duas laminas nao enxergam as posicoes uma da outra.
 */
export function useCarteiraDeCotas(nomeCarteira = "Fundos de Investimentos") {
  const { user } = useAuth();
  const { appliedVersion, dataReferenciaISO } = useDataReferencia();
  const cached = _cache.get(nomeCarteira) ?? null;
  const [carteiraInfo, setCarteiraInfo] = useState<CarteiraInfo | null>(cached?.carteiraInfo ?? null);
  const [carteiraRows, setCarteiraRows] = useState<CarteiraRFRow[]>(cached?.carteiraRows ?? []);
  const [allProductRows, setAllProductRows] = useState<DailyRow[][]>(cached?.allProductRows ?? []);
  const [productList, setProductList] = useState<ProductListItem[]>(cached?.productList ?? []);
  const [cdiRecords, setCdiRecords] = useState<CdiRecord[]>(cached?.cdiRecords ?? []);
  const [calendario, setCalendario] = useState<{ data: string; dia_util: boolean }[]>(cached?.calendario ?? []);
  const [periodo, setPeriodo] = useState<PeriodoDaCarteira | null>(cached?.periodo ?? null);
  const [loading, setLoading] = useState(_cacheVersao.get(nomeCarteira) === undefined);

  useEffect(() => {
    if (!user) return;
    if (_cacheVersao.get(nomeCarteira) === appliedVersion) return;
    (async () => {
      setLoading(true);

      const [{ data: cartBruto }, { data: custodiaData }] = await Promise.all([
        supabase
          .from("controle_de_carteiras")
          .select("nome_carteira, status, data_inicio, data_calculo, data_limite, resgate_total")
          .eq("nome_carteira", nomeCarteira)
          .eq("user_id", user.id)
          .maybeSingle(),
        supabase
          .from("custodia")
          .select("id, codigo_custodia, nome, fundo_id, instituicao_id, data_inicio, data_calculo, resgate_total, valor_investido, categorias(nome), produtos(nome), instituicoes(nome), cadastro_de_fundos(nome_curto, cnpj_classe, benchmark, dias_cotizacao_aplicacao, dias_cotizacao_resgate)")
          .eq("user_id", user.id)
          .not("fundo_id", "is", null),
      ]);

      const cartData = ateAData(cartBruto as any, dataReferenciaISO);

      // A busca traz toda posicao com `fundo_id`, de qualquer categoria. Sem este filtro o PGBL
      // apareceria TAMBEM na lamina de Fundos de Investimentos, e vice-versa.
      const fundos: FundoCustodia[] = (custodiaData || [])
        .filter((r: any) => (r.categorias?.nome || "Fundos de Investimentos") === nomeCarteira)
        .map((r: any) => ({
        id: r.id,
        codigo_custodia: r.codigo_custodia,
        nome: r.nome,
        fundo_id: r.fundo_id,
        data_inicio: r.data_inicio,
        data_calculo: r.data_calculo,
        resgate_total: r.resgate_total,
        valor_investido: Number(r.valor_investido),
        categoria_nome: r.categorias?.nome || "Fundos de Investimentos",
        produto_nome: r.produtos?.nome || "Fundos de Investimentos",
        instituicao_nome: r.instituicoes?.nome || "—",
        instituicao_id: r.instituicao_id ?? null,
        fundo: r.cadastro_de_fundos || null,
      }));

      if (fundos.length === 0 || !cartData?.data_inicio || !cartData?.data_calculo) {
        setCarteiraInfo(cartData ? (cartData as CarteiraInfo) : null);
        setCarteiraRows([]);
        setAllProductRows([]);
        setProductList([]);
        setCdiRecords([]);
        setCalendario([]);
        setPeriodo(null);
        setLoading(false);
        _cacheVersao.set(nomeCarteira, appliedVersion);
        _cache.set(nomeCarteira, { carteiraInfo: (cartData as CarteiraInfo) ?? null, carteiraRows: [], allProductRows: [], productList: [], cdiRecords: [], calendario: [], periodo: null });
        return;
      }

      const dataInicio = cartData.data_inicio!;
      // A data do cabecalho. As buscas vao ate ela; o calculo vai ate a data global efetiva e cada
      // fundo para na propria ultima cota (`src/lib/periodo.ts`).
      const dataGlobal = cartData.data_calculo!;
      // As series de mercado e o calendario vao desde o inicio REAL da carteira, nao desde o
      // comeco da janela: os motores por produto rodam a vida inteira do ativo (a quantidade
      // vem das movimentacoes acumuladas) e so o motor de carteira recorta pelo periodo.
      // Buscar a partir da janela apagava os fundos numa janela curta.
      const inicioReal = ((cartBruto as any)?.data_inicio as string | null) ?? dataInicio;

      const codigos = fundos.map((f) => f.codigo_custodia);

      // Movimentos primeiro: uma "Mudança de Fundo" traz para a posicao as cotas de um fundo que
      // nao e o da custodia (o antigo, antes da mudanca), e a busca de cotas precisa dos dois.
      const movRaw = await fetchAllRows((de, ate) => supabase.from("movimentacoes")
        .select("codigo_custodia, fundo_id, data, data_cotizacao, tipo_movimentacao, valor, quantidade, created_at")
        .eq("user_id", user.id).in("codigo_custodia", codigos).order("data").range(de, ate));
      const fundoIds = [...new Set([
        ...fundos.map((f) => f.fundo_id),
        ...movRaw.map((m: any) => m.fundo_id as string | null).filter((id): id is string => !!id),
      ])];

      // Paginado: a serie de cotas passa das 1000 linhas que o PostgREST devolve
      // por requisicao, e o corte e silencioso.
      const [calRaw, cotasRaw, cdiRaw] = await Promise.all([
        fetchAllRows((de, ate) => supabase.from("calendario_dias_uteis").select("data, dia_util")
          .gte("data", inicioReal).lte("data", dataGlobal).order("data").range(de, ate)),
        fetchAllRows((de, ate) => supabase.from("cotas_fundos").select("fundo_id, data, valor_cota")
          .in("fundo_id", fundoIds).lte("data", dataGlobal).order("data").range(de, ate)),
        fetchAllRows((de, ate) => supabase.from("historico_cdi").select("data, taxa_anual")
          .gte("data", inicioReal).lte("data", dataGlobal).order("data").range(de, ate)),
      ]);

      const calendario = calRaw.map((c: any) => ({ data: c.data, dia_util: c.dia_util }));
      const calMap = new Map<string, boolean>(calendario.map((c) => [c.data, c.dia_util]));
      const mergedCdi: CdiRecord[] = cdiRaw.map((c: any) => ({
        data: c.data, taxa_anual: Number(c.taxa_anual), dia_util: calMap.get(c.data) ?? false,
      }));
      // Ultimo dia util ate a data do cabecalho: no fim de semana o periodo termina na sexta.
      const global = dataGlobalEfetiva(calendario, dataGlobal);

      const cotasPorFundo = new Map<string, { data: string; valor_cota: number }[]>();
      for (const c of cotasRaw) {
        const arr = cotasPorFundo.get((c as any).fundo_id) || [];
        arr.push({ data: (c as any).data, valor_cota: Number((c as any).valor_cota) });
        cotasPorFundo.set((c as any).fundo_id, arr);
      }

      const movsPorCodigo = new Map<string, any[]>();
      for (const m of movRaw) {
        const arr = movsPorCodigo.get((m as any).codigo_custodia) || [];
        arr.push(m);
        movsPorCodigo.set((m as any).codigo_custodia, arr);
      }

      const prodRows: DailyRow[][] = [];
      const pList: ProductListItem[] = [];
      const periodos: { fim: string | null; comPosicao: boolean }[] = [];

      for (const f of fundos) {
        // O motor roda ate a data global efetiva: depois da ultima cota ele repete a cota com
        // variacao zero, e esse e o valor provisorio que a carteira usa ate o fim dela.
        const fim = f.resgate_total && f.resgate_total < global ? f.resgate_total : global;
        const movsDaPosicao = movsPorCodigo.get(f.codigo_custodia) || [];
        const cotas = cotasPorFundo.get(f.fundo_id) || [];
        const rows = calcularFundoDiario({
          dataInicio: f.data_inicio,
          dataCalculo: fim,
          calendario,
          cotas,
          movimentacoes: movsDaPosicao.map((m) => ({
            data: m.data,
            tipo: m.tipo_movimentacao,
            valor: Number(m.valor),
            data_cotizacao: m.data_cotizacao,
            qtd_cotas: m.quantidade != null ? Number(m.quantidade) : null,
          })),
          fundo: {
            dias_cotizacao_aplicacao: f.fundo?.dias_cotizacao_aplicacao ?? 0,
            dias_cotizacao_resgate: f.fundo?.dias_cotizacao_resgate ?? 0,
          },
        });

        prodRows.push(fundoRowsToDailyRows(rows));

        // Periodo do fundo: da aplicacao a ultima cota divulgada ou ao encerramento, que e o resgate
        // total do cadastro ou o dia em que o saldo calculado zerou (resgate em reais deixa residuo de
        // fracao de centavo). A linha para nesse dia (Daniel, 12/09/2026).
        const encerramentoFundo = (f.resgate_total && f.resgate_total <= global ? f.resgate_total : null)
          ?? encerramentoDoFundoPeloSaldo(rows);
        const fimFundo = fimDoProduto({
          dataGlobal: global, ultimoDado: ultimaDataAte(cotas, global), encerramento: encerramentoFundo,
        });
        const ult = rows.length ? rows[rows.length - 1] : null;
        // Ganho e rentabilidade DO PERIODO DO FUNDO, pela mesma conta do card e dos grupos.
        const m = metricasDoProdutoNaJanela(prodRows[prodRows.length - 1], calendario, dataInicio, fimFundo ?? global);
        // "Encerrado" vem do SALDO calculado, nao so do cadastro. `custodia.resgate_total`
        // guarda o vencimento quando o papel foi zerado por uma movimentacao do tipo
        // "Resgate" (parcial que zerou) em vez de "Resgate Total" - `resgateTotalDeMovs` so
        // enxerga a segunda. Quatro CDBs apareciam como "Em custodia" com valor R$ 0,00.
        const encerrado = (!!f.resgate_total && f.resgate_total <= global)
          || (m.existiuNaJanela && m.patrimonio <= 0.005);
        periodos.push({ fim: fimFundo, comPosicao: !encerrado && m.existiuNaJanela });
        pList.push({
          nome: f.nome || f.fundo?.nome_curto || f.produto_nome,
          valorAtualizado: encerrado ? 0 : m.patrimonio,
          ganhoFinanceiro: m.ganho,
          rentabilidade: m.rentabilidade,
          existiuNaJanela: m.existiuNaJanela,
          fim: fimFundo,
          lingueta: linguetaDoFim(fimFundo, global, !encerrado),
          // Fundo nao paga provento: o come-cotas entra como saida, nao como rendimento em caixa.
          proventos: null,
          // Fundo sem cota da CVM: "!" ao lado do nome, com encerrar ou migrar (Daniel, 12/09/2026).
          alertaSemCota: (() => {
            const desde = encerrado ? null : fundoSemCotaDesde(calendario, ultimaDataAte(cotas, global), global);
            if (!desde) return null;
            return {
              codigoCustodia: String(f.codigo_custodia),
              fundoId: f.fundo_id,
              fundoNome: f.nome || f.fundo?.nome_curto || f.produto_nome,
              instituicaoId: f.instituicao_id,
              instituicaoNome: f.instituicao_nome,
              ultimaCota: desde,
              valorCota: cotas.find((c) => c.data === desde)?.valor_cota ?? null,
            };
          })(),
          dados: dadosDaPosicao(
            ult?.valorInvestido ?? 0,
            encerrado ? 0 : (ult?.saldoCotas ?? 0),
            ultimoAte(cotas.map((c) => ({ data: c.data, valor: c.valor_cota })), fimFundo ?? fim),
          ),
          custodiante: f.instituicao_nome,
          ativo: !encerrado,
          estrategia: null,
          emissor_nome: f.fundo?.nome_curto || "—",
          analysisProduct: {
            id: f.id,
            nome: f.nome,
            codigo_custodia: f.codigo_custodia,
            data_inicio: f.data_inicio,
            data_calculo: f.data_calculo,
            data_limite: null,
            valor_investido: f.valor_investido,
            taxa: null,
            indexador: f.fundo?.benchmark ?? null,
            vencimento: null,
            modalidade: "Fundo",
            categoria_nome: f.categoria_nome,
            produto_nome: f.produto_nome,
            instituicao_nome: f.instituicao_nome,
            resgate_total: f.resgate_total,
            preco_unitario: ult?.valorCota ?? null,
            pagamento: null,
          } as any,
        });
      }

      // A carteira vai ate o maior fim entre os fundos com posicao; cards, grafico e CDI param nele.
      const per = periodoDaCarteira(periodos, global);
      const dataCalculo = per.fim ?? global;
      const info: CarteiraInfo = { ...(cartData as CarteiraInfo), data_calculo: dataCalculo };
      const result = calcularCarteiraRendaFixa({ productRows: prodRows, calendario, dataInicio, dataCalculo });

      setCarteiraInfo(info);
      setAllProductRows(prodRows);
      setProductList(pList);
      setCarteiraRows(result);
      setCdiRecords(mergedCdi);
      setCalendario(calendario);
      setPeriodo(per);
      _cacheVersao.set(nomeCarteira, appliedVersion);
      _cache.set(nomeCarteira, { carteiraInfo: info, carteiraRows: result, allProductRows: prodRows, productList: pList, cdiRecords: mergedCdi, calendario, periodo: per });
      setLoading(false);
    })();
  }, [user, appliedVersion]);

  return { carteiraInfo, carteiraRows, allProductRows, productList, cdiRecords, calendario, periodo, loading };
}

/** A lamina de Fundos de Investimentos. */
export function useCarteiraFundos() {
  return useCarteiraDeCotas("Fundos de Investimentos");
}

/** A lamina de Previdencia: PGBL e VGBL, mesmo motor, mesma tela. */
export function useCarteiraPrevidencia() {
  return useCarteiraDeCotas("Previdência");
}
