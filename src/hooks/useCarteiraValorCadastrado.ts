/**
 * Carrega e calcula a carteira de Outros Ativos: posições cujo valor é digitado por data,
 * sem série de mercado nenhuma (engine VALOR_CADASTRADO).
 *
 * Mesma forma de saída dos outros hooks de carteira - linhas diárias por posição no formato
 * DailyRow e as consolidadas - para a lâmina de Investimentos somar esta categoria pelo
 * MESMO motor de carteira que soma as outras.
 */
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useDataReferencia } from "@/contexts/DataReferenciaContext";
import {
  calcularValorCadastradoDiario, valorCadastradoRowsToDailyRows,
} from "@/lib/valorCadastradoEngine";
import { calcularCarteiraRendaFixa, CarteiraRFRow } from "@/lib/carteiraRendaFixaEngine";
import { fetchAllRows } from "@/lib/fetchAllRows";
import type { DailyRow } from "@/lib/rendaFixaEngine";
import type { CarteiraInfo, ProductListItem } from "@/hooks/useCarteiraRF";
import { ateAData } from "@/lib/janelaDaCarteira";
import { metricasDoProdutoNaJanela } from "@/lib/janelaDoProduto";
import { dadosDaPosicao } from "@/lib/detalheDaPosicao";
import { dataGlobalEfetiva, periodoDaCarteira, type PeriodoDaCarteira } from "@/lib/periodo";

export const CATEGORIA_VALOR_CADASTRADO = "Outros Ativos";

export interface PosicaoValorCadastrado {
  codigo_custodia: string;
  nome: string;
  custodiante: string;
  patrimonio: number;
  ganho: number;
  rentabilidade: number | null;
  /** Data do último valor digitado; os dias seguintes repetem ele. */
  ultimoValorEm: string | null;
  ativo: boolean;
  existiuNaJanela?: boolean;
}

let _vcCachedVersion: number | null = null;
let _vcCached: {
  carteiraInfo: CarteiraInfo | null;
  carteiraRows: CarteiraRFRow[];
  allProductRows: DailyRow[][];
  posicoes: PosicaoValorCadastrado[];
  productList: ProductListItem[];
  calendario: { data: string; dia_util: boolean }[];
  periodo: PeriodoDaCarteira | null;
} | null = null;

const VAZIO = {
  carteiraRows: [] as CarteiraRFRow[], allProductRows: [] as DailyRow[][],
  posicoes: [] as PosicaoValorCadastrado[], productList: [] as ProductListItem[],
  calendario: [] as { data: string; dia_util: boolean }[], periodo: null as PeriodoDaCarteira | null,
};

export function useCarteiraValorCadastrado() {
  const { user } = useAuth();
  const { appliedVersion, dataReferenciaISO } = useDataReferencia();
  const [carteiraInfo, setCarteiraInfo] = useState<CarteiraInfo | null>(_vcCached?.carteiraInfo ?? null);
  const [carteiraRows, setCarteiraRows] = useState<CarteiraRFRow[]>(_vcCached?.carteiraRows ?? []);
  const [allProductRows, setAllProductRows] = useState<DailyRow[][]>(_vcCached?.allProductRows ?? []);
  const [posicoes, setPosicoes] = useState<PosicaoValorCadastrado[]>(_vcCached?.posicoes ?? []);
  const [productList, setProductList] = useState<ProductListItem[]>(_vcCached?.productList ?? []);
  const [periodo, setPeriodo] = useState<PeriodoDaCarteira | null>(_vcCached?.periodo ?? null);
  const [calendario, setCalendario] = useState<{ data: string; dia_util: boolean }[]>(_vcCached?.calendario ?? []);
  const [loading, setLoading] = useState(_vcCachedVersion === null);

  useEffect(() => {
    if (!user) return;
    if (_vcCachedVersion === appliedVersion) return;
    (async () => {
      setLoading(true);

      const { data: cat } = await supabase
        .from("categorias").select("id").eq("nome", CATEGORIA_VALOR_CADASTRADO).maybeSingle();

      const guardar = (
        info: CarteiraInfo | null, rows: CarteiraRFRow[], prod: DailyRow[][],
        pos: PosicaoValorCadastrado[], list: ProductListItem[],
        cal: { data: string; dia_util: boolean }[], per: PeriodoDaCarteira | null,
      ) => {
        setCarteiraInfo(info); setCarteiraRows(rows); setAllProductRows(prod);
        setPosicoes(pos); setProductList(list); setCalendario(cal); setPeriodo(per);
        setLoading(false);
        _vcCachedVersion = appliedVersion;
        _vcCached = { carteiraInfo: info, carteiraRows: rows, allProductRows: prod, posicoes: pos, productList: list, calendario: cal, periodo: per };
      };

      if (!cat?.id) { guardar(null, ...([VAZIO.carteiraRows, VAZIO.allProductRows, VAZIO.posicoes, VAZIO.productList, VAZIO.calendario, VAZIO.periodo] as const)); return; }

      const [{ data: cartBruto }, { data: custodiaData }] = await Promise.all([
        supabase.from("controle_de_carteiras")
          .select("nome_carteira, status, data_inicio, data_calculo, data_limite, resgate_total")
          .eq("nome_carteira", CATEGORIA_VALOR_CADASTRADO).eq("user_id", user.id).maybeSingle(),
        supabase.from("custodia")
          .select("id, codigo_custodia, nome, data_inicio, data_calculo, resgate_total, instituicoes(nome)")
          .eq("user_id", user.id).eq("categoria_id", cat.id),
      ]);

      const cartData = ateAData(cartBruto as any, dataReferenciaISO);

      if (!custodiaData?.length || !cartData?.data_inicio || !cartData?.data_calculo) {
        guardar((cartData as CarteiraInfo) ?? null, VAZIO.carteiraRows, VAZIO.allProductRows, VAZIO.posicoes, VAZIO.productList, VAZIO.calendario, VAZIO.periodo);
        return;
      }

      const dataInicio = cartData.data_inicio!;
      const dataCalculo = cartData.data_calculo!;
      const inicioReal = ((cartBruto as any)?.data_inicio as string | null) ?? dataInicio;
      const ids = (custodiaData as any[]).map((r) => r.id);
      const codigos = (custodiaData as any[]).map((r) => String(r.codigo_custodia));

      const [calRaw, valoresRaw, movRaw] = await Promise.all([
        fetchAllRows((de, ate) => supabase.from("calendario_dias_uteis").select("data, dia_util")
          .gte("data", inicioReal).lte("data", dataCalculo).order("data").range(de, ate)),
        fetchAllRows((de, ate) => supabase.from("valores_de_posicao").select("custodia_id, data, valor")
          .in("custodia_id", ids).order("data").range(de, ate)),
        fetchAllRows((de, ate) => supabase.from("movimentacoes")
          .select("codigo_custodia, data, tipo_movimentacao, valor")
          .eq("user_id", user.id).in("codigo_custodia", codigos).order("data").range(de, ate)),
      ]);

      const calendario = calRaw.map((c: any) => ({ data: c.data, dia_util: c.dia_util }));
      const global = dataGlobalEfetiva(calendario, dataCalculo);

      const valoresPorCustodia = new Map<string, { data: string; valor: number }[]>();
      for (const v of valoresRaw as any[]) {
        const arr = valoresPorCustodia.get(v.custodia_id) || [];
        arr.push({ data: v.data, valor: Number(v.valor) });
        valoresPorCustodia.set(v.custodia_id, arr);
      }
      const movsPorCodigo = new Map<string, any[]>();
      for (const m of movRaw as any[]) {
        const arr = movsPorCodigo.get(String(m.codigo_custodia)) || [];
        arr.push(m);
        movsPorCodigo.set(String(m.codigo_custodia), arr);
      }

      const prodRows: DailyRow[][] = [];
      const lista: PosicaoValorCadastrado[] = [];
      const pList: ProductListItem[] = [];
      const periodos: { fim: string | null; comPosicao: boolean }[] = [];

      for (const p of custodiaData as any[]) {
        const codigo = String(p.codigo_custodia);
        const custodiante = p.instituicoes?.nome || "—";
        const valores = valoresPorCustodia.get(p.id) || [];
        // O produto roda até a data global: depois do último valor digitado ele repete,
        // que é o comportamento do carry-forward e o que a corretora também mostra.
        const fim = p.resgate_total && p.resgate_total < global ? p.resgate_total : global;

        const rows = calcularValorCadastradoDiario({
          dataInicio: p.data_inicio,
          dataCalculo: fim,
          calendario,
          valores,
          movimentacoes: (movsPorCodigo.get(codigo) || []).map((m) => ({
            data: m.data, tipo: m.tipo_movimentacao, valor: Number(m.valor),
          })),
        });

        const daily = valorCadastradoRowsToDailyRows(rows);
        prodRows.push(daily);

        const m = metricasDoProdutoNaJanela(daily, calendario, dataInicio, fim);
        const encerrado = (!!p.resgate_total && p.resgate_total <= global)
          || (m.existiuNaJanela && m.patrimonio <= 0.005);
        const ultimoValorEm = valores.length ? valores[valores.length - 1].data : null;
        periodos.push({ fim, comPosicao: !encerrado && m.existiuNaJanela });

        lista.push({
          codigo_custodia: codigo, nome: p.nome, custodiante,
          patrimonio: encerrado ? 0 : m.patrimonio,
          ganho: m.ganho, rentabilidade: m.rentIndefinida ? null : m.rentabilidade,
          ultimoValorEm, ativo: !encerrado, existiuNaJanela: m.existiuNaJanela,
        });

        pList.push({
          nome: p.nome,
          valorAtualizado: encerrado ? 0 : m.patrimonio,
          ganhoFinanceiro: m.ganho,
          rentabilidade: m.rentIndefinida ? null : m.rentabilidade,
          existiuNaJanela: m.existiuNaJanela,
          fim,
          lingueta: null,
          proventos: null,
          alertaSemCota: null,
          dados: dadosDaPosicao(0, encerrado ? 0 : m.patrimonio, null),
          custodiante,
          ativo: !encerrado,
          estrategia: null,
          emissor_nome: null,
          analysisProduct: {
            id: codigo, nome: p.nome, codigo_custodia: codigo,
            data_inicio: p.data_inicio, data_calculo: fim, data_limite: null,
            valor_investido: 0, taxa: null, indexador: null, vencimento: null,
            modalidade: "Valor Cadastrado",
            categoria_nome: CATEGORIA_VALOR_CADASTRADO,
            produto_nome: "Derivativo de Balcão",
            instituicao_nome: custodiante,
            resgate_total: p.resgate_total, preco_unitario: null, pagamento: null,
          } as any,
        });
      }

      const per = periodoDaCarteira(periodos, global);
      const fimCarteira = per.fim ?? global;
      const info: CarteiraInfo = { ...(cartData as CarteiraInfo), data_calculo: fimCarteira };
      const result = calcularCarteiraRendaFixa({ productRows: prodRows, calendario, dataInicio, dataCalculo: fimCarteira });

      guardar(info, result, prodRows, lista, pList, calendario, per);
    })();
  }, [user, appliedVersion, dataReferenciaISO]);

  return { carteiraInfo, carteiraRows, allProductRows, posicoes, productList, calendario, periodo, loading };
}
