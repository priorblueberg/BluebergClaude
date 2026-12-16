/**
 * Motor de Sincronização de Tabelas
 * 
 * Mantém custodia e controle_de_carteiras atualizadas
 * automaticamente quando movimentacoes são alteradas.
 */
import {
  ajustarMovimentosDerivados, entradaDaMigracao, ordenarMovimentosDeFundo, TIPO_MIGRACAO_ENTRADA, TIPO_MIGRACAO_SAIDA,
} from "@/lib/posicaoDeFundo";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { calcularPoupancaDiario, buildPoupancaLotesFromMovs, montarLotesPersistidos } from "@/lib/poupancaEngine";
import { calcularRendaFixaDiario } from "@/lib/rendaFixaEngine";
import { fatoresIpcaSeNecessario, limparCacheIpca, pisoDoCalendario } from "@/lib/ipcaSeries";

/**
 * Calendario e CDI inteiros, lidos UMA vez e reaproveitados.
 *
 * Antes cada titulo fazia as suas duas consultas: com 30 titulos eram 60 idas ao
 * banco de ~1000 linhas cada, e era o grosso da demora ao trocar a data de
 * referencia. Tambem passam pelo paginador, porque as duas series ja estouram o
 * teto de 1000 linhas por requisicao do PostgREST.
 */
let _seriesCache: {
  calendario: { data: string; dia_util: boolean }[];
  cdi: { data: string; taxa_anual: number }[];
} | null = null;

const _nomeCategoria = new Map<string, string>();

export function limparCacheDeSeries() {
  _seriesCache = null;
  _nomeCategoria.clear();
  limparCacheIpca();
}

async function nomeDaCategoria(categoriaId: string): Promise<string> {
  const emCache = _nomeCategoria.get(categoriaId);
  if (emCache !== undefined) return emCache;
  const { data } = await supabase.from("categorias").select("nome").eq("id", categoriaId).maybeSingle();
  const nome = (data as any)?.nome || "";
  _nomeCategoria.set(categoriaId, nome);
  return nome;
}

async function carregarSeries() {
  if (_seriesCache) return _seriesCache;
  const [calendario, cdi] = await Promise.all([
    fetchAllRows((de, ate) => supabase.from("calendario_dias_uteis")
      .select("data, dia_util").order("data").range(de, ate)),
    fetchAllRows((de, ate) => supabase.from("historico_cdi")
      .select("data, taxa_anual").order("data").range(de, ate)),
  ]);
  _seriesCache = {
    calendario: (calendario as any[]).map((c) => ({ data: c.data, dia_util: c.dia_util })),
    cdi: (cdi as any[]).map((c) => ({ data: c.data, taxa_anual: Number(c.taxa_anual) })),
  };
  return _seriesCache;
}

async function calendarioEntre(dataInicio: string, dataFim: string) {
  const { calendario } = await carregarSeries();
  // O piso recua um ciclo de IPCA inteiro: cortar o calendario na data de inicio faz o motor
  // contar menos dias uteis no primeiro ciclo e inflar o pro-rata. Ver pisoDoCalendario.
  const piso = pisoDoCalendario(dataInicio);
  return calendario.filter((c) => c.data >= piso && c.data <= dataFim);
}

/** Fetch CDI records if the product uses CDI indexador */
async function fetchCdiIfNeeded(
  indexador: string | null,
  dataInicio: string,
  dataFim: string
): Promise<{ data: string; taxa_anual: number }[] | undefined> {
  if (!indexador || !indexador.includes("CDI")) return undefined;
  const { cdi } = await carregarSeries();
  return cdi.filter((c) => c.data >= dataInicio && c.data <= dataFim);
}

// ── Resgate no Vencimento Auto Sync ──

type SyncCustodiaBase = {
  vencimento: string | null;
  resgate_total: string | null;
  modalidade: string | null;
  taxa: number | null;
  data_inicio: string;
  categoria_id: string;
  produto_id: string;
  instituicao_id: string | null;
  emissor_id: string | null;
  pagamento: string | null;
  indexador: string | null;
  nome: string | null;
  preco_unitario: number | null;
  /** Vinculo com o cadastro de titulos, herdado pelas movimentacoes automaticas. */
  titulo_id?: string | null;
};

function formatValorExtrato(valor: number, precoUnitario: number, quantidade: number) {
  const fmtBR = (v: number) =>
    v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return `R$ ${fmtBR(valor)} (${fmtBR(precoUnitario)} x ${fmtBR(quantidade)})`;
}

/**
 * Recalculate manual "Resgate Total" rows created by the "Fechar Posição" flow.
 * These rows are derived values and must be updated when earlier movimentações change.
 *
 * E a mesma semantica do "Fechar posicao" do Gorila, que a boleta dele descreve assim: a
 * transacao "se ajusta automaticamente as mudancas no historico anterior a data da transacao,
 * garantindo que a posicao do ativo fique zerada ao final do dia, mesmo com insercoes
 * posteriores de transacoes em datas passadas".
 *
 * Medido em 06/09/2026 num CDB 100% do CDI: fechado em 20/08/2026 por R$ 12.395,97, um aporte
 * retroativo de R$ 5.000,00 em 10/06/2026 reescreveu o fechamento para **R$ 17.531,52** dos
 * dois lados, com a posicao seguindo zerada e P&L de R$ 2.531,52.
 *
 * A poupanca tem motor proprio e por isso ficava de fora; sem o recalculo, o aporte retroativo
 * reabria a posicao com resIduo (R$ 5.067,41 no teste), enquanto o Gorila a mantinha fechada.
 */
async function syncManualResgatesTotais(
  codigoCustodia: string,
  userId: string,
  custodiaRecord: SyncCustodiaBase
) {
  try {
    // `valor_fixado` fica de fora: e uma venda no mercado secundario, onde o valor recebido
    // e um fato, nao um calculo. Recalcular pela curva apagaria o preco real da venda.
    // Ver PRODUTOS_NEGOCIAVEIS_SECUNDARIO em rendaFixaEngine.
    const { data: manualResgates } = await supabase
      .from("movimentacoes")
      .select("id, data")
      .eq("codigo_custodia", codigoCustodia)
      .eq("user_id", userId)
      .eq("tipo_movimentacao", "Resgate Total")
      .eq("origem", "manual")
      .eq("valor_fixado", false)
      .order("data");

    if (!manualResgates || manualResgates.length === 0) return;

    const ehPoupanca = custodiaRecord.modalidade === "Poupança";

    const lastResgateDate = manualResgates[manualResgates.length - 1].data;

    // Ate o vencimento, pelo mesmo motivo das telas: as datas de cupom sao
    // contadas a partir dele.
    const fimSerie = [lastResgateDate, custodiaRecord.vencimento ?? "", custodiaRecord.resgate_total ?? ""]
      .reduce((maior, d) => (d > maior ? d : maior), lastResgateDate);

    const [calendario, { data: movs }] = await Promise.all([
      calendarioEntre(custodiaRecord.data_inicio, fimSerie),
      supabase
        .from("movimentacoes")
        .select("id, data, tipo_movimentacao, valor")
        .eq("codigo_custodia", codigoCustodia)
        .eq("user_id", userId)
        .neq("tipo_movimentacao", "Resgate no Vencimento")
        .order("data"),
    ]);

    if (!calendario || !movs) return;

    const cdiRecords = ehPoupanca
      ? []
      : await fetchCdiIfNeeded(custodiaRecord.indexador, custodiaRecord.data_inicio, lastResgateDate);

    // Serie do BCB: a poupanca credita pela taxa oficial, nao pelo CDI.
    const rendimentoPoupanca = ehPoupanca
      ? (await fetchAllRows<{ data: string; rendimento_mensal: number }>((de, ate) =>
          supabase.from("historico_poupanca_rendimento").select("data, rendimento_mensal")
            .gte("data", custodiaRecord.data_inicio).lte("data", lastResgateDate)
            .order("data").range(de, ate))).map((r) => ({
              data: r.data, rendimento_mensal: Number(r.rendimento_mensal),
            }))
      : [];

    for (const manualResgate of manualResgates) {
      // NAO cortar o calendario na data do resgate: o motor conta as datas de
      // cupom a partir do vencimento e precisa dos dias uteis ate la. Ele ja para
      // sozinho em dataCalculo. Cortando aqui, titulo com cupom recalculava o
      // "Resgate Total" pelo principal - o Fechar Posicao gravava R$ 110.000,00
      // onde a boleta tinha mostrado R$ 113.131,56.
      const movsAteData = movs
        .filter((mov) => mov.id !== manualResgate.id && mov.data <= manualResgate.data)
        .map((mov) => ({
          data: mov.data,
          tipo_movimentacao: mov.tipo_movimentacao,
          valor: Number(mov.valor),
        }));

      if (calendario.length === 0) continue;

      const ipcaFatores = await fatoresIpcaSeNecessario({
        indexador: custodiaRecord.indexador,
        vencimento: custodiaRecord.vencimento,
        calendario,
        dataInicio: custodiaRecord.data_inicio,
        produtoNome: await nomeDoProduto(custodiaRecord.produto_id),
      });

      const rows = ehPoupanca
        ? calcularPoupancaDiario({
            dataInicio: custodiaRecord.data_inicio,
            dataCalculo: manualResgate.data,
            calendario,
            movimentacoes: movsAteData,
            lotes: buildPoupancaLotesFromMovs(movsAteData),
            selicRecords: [],
            poupancaRendimentoRecords: rendimentoPoupanca,
          })
        : calcularRendaFixaDiario({
            dataInicio: custodiaRecord.data_inicio,
            dataCalculo: manualResgate.data,
            taxa: custodiaRecord.taxa || 0,
            modalidade: custodiaRecord.modalidade || "Prefixado",
            puInicial: custodiaRecord.preco_unitario || 1000,
            produtoNome: await nomeDoProduto(custodiaRecord.produto_id),
            calendario,
            movimentacoes: movsAteData,
            dataResgateTotal: null,
            pagamento: custodiaRecord.pagamento,
            vencimento: custodiaRecord.vencimento,
            indexador: custodiaRecord.indexador,
            cdiRecords,
            ipcaFatores,
          });

      const rowDia = rows[rows.length - 1];
      if (!rowDia) continue;

      const valor = Math.max(rowDia.liquido, 0);

      if (ehPoupanca) {
        // Poupanca nao tem cota nem PU: o Gorila mostra Quantidade como "-".
        await supabase
          .from("movimentacoes")
          .update({ valor, preco_unitario: null, quantidade: null, valor_extrato: formatValorExtrato(valor, 0, 0) })
          .eq("id", manualResgate.id);
        continue;
      }

      const isNoVencimento = custodiaRecord.pagamento === "No Vencimento";

      let precoUnitario: number;
      let quantidade: number;

      if (isNoVencimento) {
        precoUnitario = rowDia.precoUnitario;
        quantidade = precoUnitario > 0 ? valor / precoUnitario : 0;
      } else {
        precoUnitario = rowDia.puJurosPeriodicos;
        quantidade = precoUnitario > 0 ? valor / precoUnitario : 0;
      }

      await supabase
        .from("movimentacoes")
        .update({
          valor,
          preco_unitario: precoUnitario,
          quantidade,
          valor_extrato: formatValorExtrato(valor, precoUnitario, quantidade),
        })
        .eq("id", manualResgate.id);
    }
  } catch (err) {
    console.error("syncManualResgatesTotais: erro ao recalcular Resgate Total", err);
  }
}

/**
 * Automatically creates or removes a "Resgate no Vencimento" movimentacao
 * when resgate_total === vencimento AND vencimento < today (real date).
 */
async function syncResgateNoVencimento(
  codigoCustodia: string,
  userId: string,
  custodiaRecord: SyncCustodiaBase,
  /** O chamador garante que nao ha movimentacao automatica: dispensa a consulta. */
  semAutomaticos?: boolean,
) {
  const hoje = new Date().toISOString().slice(0, 10);
  const { vencimento, resgate_total } = custodiaRecord;

  const shouldCreate =
    vencimento && resgate_total && resgate_total === vencimento && vencimento < hoje;

  if (semAutomaticos && !shouldCreate) return;

  // Find ALL existing auto resgates (to clean up any duplicates)
  const { data: existingAutos } = await supabase
    .from("movimentacoes")
    .select("id")
    .eq("codigo_custodia", codigoCustodia)
    .eq("user_id", userId)
    .eq("tipo_movimentacao", "Resgate no Vencimento")
    .eq("origem", "automatico");

  if (!shouldCreate) {
    // Remove all existing auto resgates
    if (existingAutos && existingAutos.length > 0) {
      await supabase
        .from("movimentacoes")
        .delete()
        .eq("codigo_custodia", codigoCustodia)
        .eq("user_id", userId)
        .eq("tipo_movimentacao", "Resgate no Vencimento")
        .eq("origem", "automatico");
    }
    return;
  }

  // Keep only the first, delete duplicates
  let existingId: string | null = null;
  if (existingAutos && existingAutos.length > 0) {
    existingId = existingAutos[0].id;
    if (existingAutos.length > 1) {
      const duplicateIds = existingAutos.slice(1).map(a => a.id);
      await supabase
        .from("movimentacoes")
        .delete()
        .in("id", duplicateIds);
    }
  }

  // Calculate liquido and cota via engine
  try {
    const calendario = await calendarioEntre(custodiaRecord.data_inicio, vencimento!);

    const { data: movs } = await supabase
      .from("movimentacoes")
      .select("data, tipo_movimentacao, valor")
      .eq("codigo_custodia", codigoCustodia)
      .eq("user_id", userId)
      .neq("tipo_movimentacao", "Resgate no Vencimento")
      .order("data");

    if (!calendario || !movs) return;

    const cdiRecords = await fetchCdiIfNeeded(custodiaRecord.indexador, custodiaRecord.data_inicio, vencimento!);
    const ipcaFatores = await fatoresIpcaSeNecessario({
      indexador: custodiaRecord.indexador,
      vencimento: custodiaRecord.vencimento,
      calendario,
      dataInicio: custodiaRecord.data_inicio,
      produtoNome: await nomeDoProduto(custodiaRecord.produto_id),
    });

    const rows = calcularRendaFixaDiario({
      dataInicio: custodiaRecord.data_inicio,
      dataCalculo: vencimento!,
      taxa: custodiaRecord.taxa || 0,
      modalidade: custodiaRecord.modalidade || "Prefixado",
      puInicial: custodiaRecord.preco_unitario || 1000,
      produtoNome: await nomeDoProduto(custodiaRecord.produto_id),
      calendario,
      movimentacoes: movs,
      dataResgateTotal: custodiaRecord.resgate_total,
      pagamento: custodiaRecord.pagamento,
      vencimento: custodiaRecord.vencimento,
      indexador: custodiaRecord.indexador,
      cdiRecords,
      ipcaFatores,
    });

    if (rows.length === 0) return;

    const lastRow = rows[rows.length - 1];
    const isNoVencimento = custodiaRecord.pagamento === "No Vencimento";

    let valor: number;
    let precoUnitario: number;
    let quantidade: number;

    if (isNoVencimento) {
      valor = lastRow.resgates + lastRow.jurosPago;
      precoUnitario = lastRow.precoUnitario;
      quantidade = lastRow.qtdResgate2 > 0 ? lastRow.qtdResgate2 : (precoUnitario > 0 ? valor / precoUnitario : 0);
    } else {
      valor = lastRow.resgates + lastRow.jurosPago;
      precoUnitario = lastRow.puJurosPeriodicos;
      quantidade = lastRow.qtdResgate2 > 0 ? lastRow.qtdResgate2 : (precoUnitario > 0 ? valor / precoUnitario : 0);
    }

    const movData = {
      user_id: userId,
      data: vencimento!,
      tipo_movimentacao: "Resgate no Vencimento",
      codigo_custodia: codigoCustodia,
      categoria_id: custodiaRecord.categoria_id,
      produto_id: custodiaRecord.produto_id,
      instituicao_id: custodiaRecord.instituicao_id,
      emissor_id: custodiaRecord.emissor_id,
      // O vinculo com o papel, nao uma copia dos termos dele: e a custodia que sabe qual
      // titulo e. Sem isto a automatica nascia orfa a cada reprocessamento.
      titulo_id: (custodiaRecord as any).titulo_id ?? null,
      preco_unitario: precoUnitario,
      quantidade,
      valor,
      valor_extrato: formatValorExtrato(valor, precoUnitario, quantidade),
      nome_ativo: custodiaRecord.nome,
      origem: "automatico",
    };

    if (existingId) {
      await supabase.from("movimentacoes").update(movData).eq("id", existingId);
    } else {
      await supabase.from("movimentacoes").insert(movData);
    }
  } catch (err) {
    console.error("syncResgateNoVencimento: erro ao calcular/inserir", err);
  }
}

// ── Poupança Lotes Sync ──

/** Sync poupanca_lotes based on movimentacoes for a given codigo_custodia */
async function syncPoupancaLotes(codigoCustodia: string, userId: string, custodiaId?: string) {
  // Fetch all movimentacoes for this poupança
  const { data: allMovs } = await supabase
    .from("movimentacoes")
    .select("*")
    .eq("codigo_custodia", codigoCustodia)
    .eq("user_id", userId)
    .order("data", { ascending: true });

  if (!allMovs) return;

  // Get custodia id if not provided
  let cusId = custodiaId;
  if (!cusId) {
    const { data: cust } = await supabase
      .from("custodia")
      .select("id")
      .eq("codigo_custodia", codigoCustodia)
      .eq("user_id", userId)
      .maybeSingle();
    cusId = cust?.id;
  }

  // Delete existing lotes and recreate from movimentacoes
  await supabase
    .from("poupanca_lotes")
    .delete()
    .eq("codigo_custodia", codigoCustodia)
    .eq("user_id", userId);

  // A montagem dos lotes (aporte vira lote, resgate consome por FIFO) vive no `poupancaEngine`,
  // junto da regra da data-base. Aqui ela so era testavel pelo banco, e foi por isso que gravou
  // o dia CRU do deposito em `dia_aniversario` ate 09/09/2026: a regra dos dias 29, 30 e 31
  // estava a poucas linhas dela, no outro arquivo, e esta copia nao a conhecia.
  const activeLotes = montarLotesPersistidos(allMovs);
  if (activeLotes.length === 0) return;

  const lotesToInsert = activeLotes.map(l => ({
    user_id: userId,
    custodia_id: cusId || null,
    codigo_custodia: codigoCustodia,
    data_aplicacao: l.data_aplicacao,
    dia_aniversario: l.dia_aniversario,
    valor_principal: l.valor_principal,
    valor_atual: l.valor_atual,
    rendimento_acumulado: 0,
    status: "ativo",
  }));

  const { error } = await supabase
    .from("poupanca_lotes")
    .insert(lotesToInsert);

  if (error) console.error("syncPoupancaLotes: erro ao inserir lotes", error);
}

// ── Custodia Sync ──

/**
 * Inicio da SERIE de uma custodia: a primeira movimentacao, seja ela qual for - nao a
 * aplicacao inicial.
 *
 * As duas datas coincidem no caso normal. Deixam de coincidir quando a data da aplicacao e
 * editada para depois de um resgate: o resgate fica antes do inicio da serie e o motor
 * simplesmente nao o enxerga. A posicao aparece saudavel e o dinheiro resgatado some do
 * calculo - no teste de 06/09/2026 um resgate de R$ 1.000 sumiu e o papel exibiu R$ 505,20
 * positivos, sem nenhum sinal na tela.
 *
 * O Gorila nao tem marco de inicio: a posicao e o resultado das transacoes. Medido no mesmo
 * dia, movendo uma venda de Euro para antes de qualquer compra, ele manteve a quantidade
 * final (70.996,5) e levou a posicao a negativo no intervalo, com a rentabilidade indo de
 * 8,97% para 16,18%. A regra aqui passa a ser a mesma.
 *
 * As CARACTERISTICAS do papel (produto, modalidade, taxa, vencimento) continuam vindo da
 * aplicacao inicial: uma coisa e quando a serie comeca, outra e o que o titulo e.
 */
export function inicioDaSerieDeMovs(movs: { data?: string | null }[], fallback: string): string {
  return movs.reduce((menor, m) => (m.data && m.data < menor ? m.data : menor), fallback);
}

/** Compute resgate_total for a Renda Fixa custodia record */
type MovResgate = { codigo_custodia: string | number; data: string; tipo_movimentacao: string };

/**
 * Data em que a posicao foi encerrada, a partir das movimentacoes JA carregadas.
 *
 * Regra: vale o "Resgate Total" mais recente, salvo se houver aplicacao depois
 * dele - nesse caso a posicao voltou a existir e quem encerra e o vencimento.
 */
export function resgateTotalDeMovs(movs: MovResgate[], vencimento: string | null): string | null {
  const totais = movs
    .filter((m) => m.tipo_movimentacao === "Resgate Total")
    .map((m) => m.data)
    .sort();
  if (totais.length === 0) return vencimento || null;

  const ultimo = totais[totais.length - 1];
  const houveAplicacaoDepois = movs.some(
    (m) => ["Aplicação Inicial", "Aplicação"].includes(m.tipo_movimentacao) && m.data > ultimo,
  );
  return houveAplicacaoDepois ? (vencimento || null) : ultimo;
}

/**
 * Todas as movimentacoes que interessam ao encerramento, agrupadas por codigo.
 *
 * Antes cada custodia fazia as suas proprias consultas: no recalculo completo
 * eram 232 idas ao banco so para isso, mais da metade do tempo total. Agora sao
 * duas (paginadas) e o resto e memoria.
 */
export async function indiceDeEncerramento(userId: string): Promise<Map<string, MovResgate[]>> {
  const linhas = await fetchAllRows<MovResgate>((de, ate) =>
    supabase
      .from("movimentacoes")
      .select("codigo_custodia, data, tipo_movimentacao")
      .eq("user_id", userId)
      .in("tipo_movimentacao", ["Resgate Total", "Aplicação Inicial", "Aplicação"])
      .range(de, ate),
  );

  const indice = new Map<string, MovResgate[]>();
  for (const l of linhas) {
    const chave = String(l.codigo_custodia);
    const arr = indice.get(chave) || [];
    arr.push(l);
    indice.set(chave, arr);
  }
  return indice;
}


/** Compute data_calculo based on data_referencia, resgate_total, and data_limite */
function computeDataCalculo(dataReferencia: string, resgateTotal: string | null, dataLimite: string | null): string | null {
  if (!resgateTotal && !dataLimite) return dataReferencia;

  // If data_referencia >= resgate_total, use resgate_total
  if (resgateTotal && dataReferencia >= resgateTotal) {
    return resgateTotal;
  }

  // If data_referencia < resgate_total:
  // Check data_limite
  if (dataLimite) {
    if (dataReferencia >= dataLimite) {
      return dataLimite;
    } else {
      return dataReferencia;
    }
  }

  return dataReferencia;
}

/** After inserting/updating a movimentacao, upsert the corresponding custodia record */
/**
 * @param precarregado o que o chamador ja tem em memoria. O reprocessamento
 *   acabou de ler e reescrever todas as movimentacoes do codigo: sem isto, esta
 *   funcao repetia as duas leituras por titulo.
 */
/**
 * Id do produto "Poupança", em cache de modulo.
 *
 * A alternativa era carregar o nome do produto junto de cada movimentacao, o que somaria uma
 * leitura por titulo no reprocessamento inteiro. Aqui e uma consulta por sessao.
 */
let _idProdutoPoupanca: string | null | undefined;
export async function produtoPoupancaId(): Promise<string | null> {
  if (_idProdutoPoupanca !== undefined) return _idProdutoPoupanca;
  const { data } = await supabase.from("produtos").select("id").eq("nome", "Poupança").maybeSingle();
  _idProdutoPoupanca = (data as any)?.id ?? null;
  return _idProdutoPoupanca;
}

/**
 * Nome do produto pelo id, em cache na sessao. O motor precisa dele para saber para que lado anda
 * o cupom que cai em dia nao util (CRA, CRI e debenture pagam no dia util seguinte).
 */
const _nomeDoProduto = new Map<string, string>();
export async function nomeDoProduto(produtoId: string | null | undefined): Promise<string | null> {
  if (!produtoId) return null;
  const emCache = _nomeDoProduto.get(produtoId);
  if (emCache !== undefined) return emCache;
  const { data } = await supabase.from("produtos").select("nome").eq("id", produtoId).maybeSingle();
  const nome = (data as { nome?: string } | null)?.nome ?? null;
  if (nome) _nomeDoProduto.set(produtoId, nome);
  return nome;
}

export async function syncCustodiaFromMovimentacao(
  movimentacaoId: string,
  dataReferencia?: string,
  precarregado?: {
    mov: any;
    categoriaNome: string;
    todasMovs: any[];
    /** true quando o chamador acabou de apagar as movimentacoes automaticas. */
    semAutomaticos?: boolean;
  },
) {
  const refDate = dataReferencia || new Date().toISOString().slice(0, 10);

  let mov: any = precarregado?.mov ?? null;
  if (!mov) {
    const { data, error } = await supabase
      .from("movimentacoes")
      .select("*, categorias(nome)")
      .eq("id", movimentacaoId)
      .single();
    if (error || !data) {
      console.error("syncCustodia: movimentação não encontrada", error);
      return;
    }
    mov = data;
  }

  const categoriaNome = precarregado?.categoriaNome ?? ((mov as any).categorias?.nome || "");
  const isRendaFixa = categoriaNome === "Renda Fixa";
  // Poupanca e um PRODUTO dentro de Renda Fixa, como no Gorila (la ela aparece na lista de
  // tipos ao lado de CDB e LCI, e a posicao entra sob Renda Fixa). Nao da para detectar pela
  // categoria nem por coluna da movimentacao: ela nao tem titulo no cadastro.
  let isPoupanca = mov.produto_id === (await produtoPoupancaId());

  if (!mov.codigo_custodia) return;

  // Todas as movimentacoes do codigo. Vem do chamador quando ele ja as tem.
  const allMovs = precarregado?.todasMovs ?? (await supabase
    .from("movimentacoes")
    .select("*")
    .eq("codigo_custodia", mov.codigo_custodia)
    .eq("user_id", mov.user_id)
    .order("data", { ascending: true })).data;

  // ── Ensure "Aplicação Inicial" is always the earliest application ──
  const aplicacoes = (allMovs || []).filter(
    (m: any) => ["Aplicação Inicial", "Aplicação"].includes(m.tipo_movimentacao)
  );
  if (aplicacoes.length > 1) {
    // Sort by date ascending — the earliest should be "Aplicação Inicial"
    const sorted = [...aplicacoes].sort((a, b) => a.data.localeCompare(b.data));
    const earliest = sorted[0];
    // If the earliest is not "Aplicação Inicial", swap types
    if (earliest.tipo_movimentacao !== "Aplicação Inicial") {
      // Find current "Aplicação Inicial" and demote it
      const currentInicial = sorted.find((m) => m.tipo_movimentacao === "Aplicação Inicial");
      if (currentInicial) {
        await supabase
          .from("movimentacoes")
          .update({ tipo_movimentacao: "Aplicação" })
          .eq("id", currentInicial.id);
      }
      // Promote earliest to "Aplicação Inicial"
      await supabase
        .from("movimentacoes")
        .update({ tipo_movimentacao: "Aplicação Inicial" })
        .eq("id", earliest.id);
      // Update local references
      if (currentInicial) currentInicial.tipo_movimentacao = "Aplicação";
      earliest.tipo_movimentacao = "Aplicação Inicial";
    }
  }

  // Find the first application (Aplicação Inicial) for base fields
  const aplicacaoInicial = (allMovs || []).find(
    (m: any) => m.tipo_movimentacao === "Aplicação Inicial"
  ) || (allMovs || []).find(
    (m: any) => m.tipo_movimentacao === "Aplicação"
  ) || mov;

  /**
   * Termos do papel: vem do CADASTRO quando ha titulo, nao das colunas da movimentacao.
   *
   * Um CDB emitido a 102% do CDI com vencimento em 31/12/2029 e um papel so, e varios
   * clientes compram o mesmo - quem define os termos foi o emissor. Enquanto eles viviam
   * copiados em cada movimentacao, editar um aporte reescrevia o papel e renomear uma linha
   * deixava as outras para tras. Com o cadastro, ha um lugar unico que responde "o que este
   * titulo e", e a custodia passa a ser so uma materializacao dele.
   *
   * Sem titulo (fundo, moeda, poupanca e o legado ainda nao migrado) vale a aplicacao
   * inicial, como antes.
   */
  const titulo = aplicacaoInicial.titulo_id
    ? (await supabase
        .from("cadastro_de_titulos")
        .select("emissor_id, modalidade, indexador, taxa, vencimento, pagamento, preco_emissao, nome")
        .eq("id", aplicacaoInicial.titulo_id)
        .maybeSingle()).data as any
    : null;

  const termos = {
    modalidade: titulo?.modalidade ?? null,
    indexador: titulo?.indexador ?? null,
    taxa: titulo?.taxa ?? null,
    vencimento: titulo?.vencimento ?? null,
    pagamento: titulo?.pagamento ?? null,
    preco_unitario: titulo?.preco_emissao ?? aplicacaoInicial.preco_unitario,
    emissor_id: titulo?.emissor_id ?? aplicacaoInicial.emissor_id,
    nome: titulo?.nome ?? aplicacaoInicial.nome_ativo,
  };


  const inicioDaSerie = inicioDaSerieDeMovs(allMovs || [], aplicacaoInicial.data as string);

  // valor_investido = CUSTO, na convencao do Gorila (2026-08-22):
  //  - aplicacao entra pelo valor pago;
  //  - resgate parcial baixa quantidade x custo medio, NAO o valor bruto recebido (subtrair o
  //    bruto derruba o custo demais: um resgate de 25% do saldo tirava 25% do saldo, e nao do
  //    principal);
  //  - resgate que zera (ou excede) as cotas ENCERRA a posicao: o custo vai a zero. E o mesmo
  //    criterio para venda total e para vencimento, e dispensa olhar o tipo da movimentacao --
  //    quem encerra e o tamanho do resgate, exatamente como no Gorila.
  let valorInvestidoLiquido = 0;
  let cotasCusto = 0;
  const movsOrdenadas = [...(allMovs || [])].sort((a: any, b: any) => String(a.data).localeCompare(String(b.data)));
  for (const m of movsOrdenadas) {
    const qtd = Number(m.quantidade) || (Number(m.preco_unitario) > 0 ? Number(m.valor) / Number(m.preco_unitario) : 0);
    if (["Aplicação Inicial", "Aplicação", "Aporte Adicional"].includes(m.tipo_movimentacao)) {
      valorInvestidoLiquido += Number(m.valor);
      cotasCusto += qtd;
    } else if (["Resgate", "Resgate no Vencimento", "Resgate Total"].includes(m.tipo_movimentacao)) {
      if (cotasCusto - qtd < 1e-6) {
        valorInvestidoLiquido = 0;
        cotasCusto = 0;
      } else {
        valorInvestidoLiquido -= qtd * (valorInvestidoLiquido / cotasCusto);
        cotasCusto -= qtd;
      }
    }
  }
  // Titulo ja vencido tambem encerra: custo zero. Nao da para depender da movimentacao de
  // "Resgate no Vencimento", porque ela e criada DEPOIS desta gravacao no reprocessamento -- na
  // primeira passada ela ainda nao existe e o custo ficaria de pe indefinidamente.
  const vencimentoDoTitulo = termos.vencimento as string | null;
  if (isRendaFixa && !isPoupanca && vencimentoDoTitulo && vencimentoDoTitulo <= refDate) {
    valorInvestidoLiquido = 0;
  }
  if (valorInvestidoLiquido < 0) valorInvestidoLiquido = 0;
  valorInvestidoLiquido = Math.round(valorInvestidoLiquido * 100) / 100;

  // Compute resgate_total (for RF non-poupança or poupança with resgate total)
  let resgateTotal: string | null = null;
  if (isRendaFixa && !isPoupanca) {
    resgateTotal = resgateTotalDeMovs((allMovs || []) as any, termos.vencimento);
  } else if (isPoupanca) {
    // For Poupança, compute resgate_total from manual "Resgate Total" movements
    resgateTotal = resgateTotalDeMovs((allMovs || []) as any, null);
  }

  // Compute data_limite — Poupança gets a far-future date so the portfolio stays active
  const dataLimite = isPoupanca ? "2040-12-31" : (isRendaFixa ? termos.vencimento : null);

  // Compute data_calculo
  const dataCalculo = computeDataCalculo(refDate, resgateTotal, dataLimite);

  // Derive estrategia from modalidade + indexador
  const derivedEstrategia = (() => {
    const mod = termos.modalidade;
    const idx = termos.indexador;
    if (mod === "Poupança") return "Poupança";
    if (mod === "Prefixado") return "Prefixado";
    if ((mod === "Pos Fixado" || mod === "Pós Fixado") && idx === "CDI") return "Pós Fixado CDI";
    if (mod === "Mista" && idx === "CDI") return "Pós Fixado CDI + Taxa";
    return null;
  })();

  const custodiaData = {
    codigo_custodia: mov.codigo_custodia,
    data_inicio: inicioDaSerie,
    produto_id: aplicacaoInicial.produto_id,
    tipo_movimentacao: aplicacaoInicial.tipo_movimentacao,
    instituicao_id: aplicacaoInicial.instituicao_id,
    // A poupanca nao tem titulo no cadastro, entao os termos vem nulos de la. A modalidade e
    // o que o hook da carteira usa para mandar o papel ao motor certo (`rfProducts.filter(p =>
    // p.modalidade === "Poupança")`) - sem ela a poupanca cairia no motor de renda fixa.
    modalidade: isPoupanca ? "Poupança" : termos.modalidade,
    indexador: termos.indexador,
    taxa: termos.taxa,
    valor_investido: valorInvestidoLiquido,
    preco_unitario: termos.preco_unitario,
    // Poupanca nao tem cota: o Gorila mostra a coluna Quantidade como "-".
    quantidade: isPoupanca ? null : aplicacaoInicial.quantidade,
    vencimento: termos.vencimento,
    emissor_id: termos.emissor_id,
    pagamento: termos.pagamento,
    nome: termos.nome,
    categoria_id: aplicacaoInicial.categoria_id,
    user_id: mov.user_id,
    data_limite: dataLimite,
    alocacao_patrimonial: "Renda Fixa",
    multiplicador: categoriaNome || null,
    resgate_total: resgateTotal,
    data_calculo: dataCalculo,
    pu_inicial: termos.preco_unitario,
    estrategia: derivedEstrategia,
  };

  // Upsert pelo indice unico (user_id, codigo_custodia): evita a consulta previa
  // para decidir entre insert e update, e e idempotente se dois recalculos se
  // cruzarem.
  const { error: upsertErr } = await supabase
    .from("custodia")
    .upsert(custodiaData, { onConflict: "user_id,codigo_custodia" });
  if (upsertErr) console.error("syncCustodia: erro ao gravar", upsertErr);

  // Sync manual "Resgate Total" values created by the "Fechar Posição" flow.
  // A poupanca entra aqui tambem: ela tem motor proprio, tratado dentro da funcao.
  if (isRendaFixa) {
    await syncManualResgatesTotais(mov.codigo_custodia, mov.user_id!, {
      vencimento: termos.vencimento,
      resgate_total: resgateTotal,
      // A poupanca nao tem titulo no cadastro, entao `termos.modalidade` vem nula e a funcao
      // cairia no motor de renda fixa com taxa 0 - o recalculo devolvia o PRINCIPAL
      // (R$ 15.000,00 no teste de 06/09/2026, onde o certo era R$ 16.256,95).
      modalidade: isPoupanca ? "Poupança" : termos.modalidade,
      taxa: termos.taxa,
      data_inicio: inicioDaSerie,
      categoria_id: aplicacaoInicial.categoria_id,
      produto_id: aplicacaoInicial.produto_id,
      instituicao_id: aplicacaoInicial.instituicao_id,
      emissor_id: termos.emissor_id,
      pagamento: termos.pagamento,
      indexador: termos.indexador,
      nome: termos.nome,
      preco_unitario: termos.preco_unitario,
      // O vinculo com o papel viaja junto: e ele que a movimentacao automatica precisa herdar.
      titulo_id: (aplicacaoInicial as any).titulo_id ?? null,
    });

    // Sync automatic "Resgate no Vencimento"
    await syncResgateNoVencimento(mov.codigo_custodia, mov.user_id!, {
      vencimento: termos.vencimento,
      resgate_total: resgateTotal,
      modalidade: termos.modalidade,
      taxa: termos.taxa,
      data_inicio: inicioDaSerie,
      categoria_id: aplicacaoInicial.categoria_id,
      produto_id: aplicacaoInicial.produto_id,
      instituicao_id: aplicacaoInicial.instituicao_id,
      emissor_id: termos.emissor_id,
      pagamento: termos.pagamento,
      indexador: termos.indexador,
      nome: termos.nome,
      preco_unitario: termos.preco_unitario,
      // O vinculo com o papel viaja junto: e ele que a movimentacao automatica precisa herdar.
      titulo_id: (aplicacaoInicial as any).titulo_id ?? null,
    }, precarregado?.semAutomaticos);
  }

  // ── Sync Poupança lotes ──
  if (isPoupanca) {
    // Sem o id em maos: a propria funcao busca a custodia quando precisa, e so
    // a poupanca precisa. Consultar aqui custava uma ida ao banco por titulo.
    await syncPoupancaLotes(mov.codigo_custodia, mov.user_id!, undefined);
  }
}

/** After deleting a movimentacao, remove the custodia record if no more movimentacoes reference it */
export async function syncCustodiaOnDelete(codigoCustodia: string, userId: string, dataReferencia?: string) {
  if (!codigoCustodia) return;

  const { data: remaining } = await supabase
    .from("movimentacoes")
    .select("id")
    .eq("codigo_custodia", codigoCustodia)
    .eq("user_id", userId)
    .limit(1);

  if (!remaining || remaining.length === 0) {
    await supabase
      .from("custodia")
      .delete()
      .eq("codigo_custodia", codigoCustodia)
      .eq("user_id", userId);
  } else {
    await syncCustodiaFromMovimentacao(remaining[0].id, dataReferencia);
  }
}

// ── Controle de Carteiras Sync ──

/** Recalculate controle_de_carteiras for a specific category */
export async function syncControleCarteiras(categoriaId: string, userId: string, dataReferencia?: string) {
  const refDate = dataReferencia || new Date().toISOString().slice(0, 10);

  const { data: catData } = await supabase
    .from("categorias")
    .select("nome")
    .eq("id", categoriaId)
    .single();
  const categoriaNome = catData?.nome || "Desconhecida";

  const { data: custodiaRows } = await supabase
    .from("custodia")
    .select("data_inicio, data_limite, data_calculo")
    .eq("categoria_id", categoriaId)
    .eq("user_id", userId);

  if (!custodiaRows || custodiaRows.length === 0) {
    await supabase
      .from("controle_de_carteiras")
      .delete()
      .eq("categoria_id", categoriaId)
      .eq("user_id", userId)
      .neq("nome_carteira", "Investimentos");
    await syncCarteiraGeral(userId, refDate);
    return;
  }

  const dates = (field: string) =>
    (custodiaRows || []).map((r: any) => r[field]).filter(Boolean).sort();

  const dataInicio = dates("data_inicio")[0] || null;
  const dataLimite = dates("data_limite").reverse()[0] || null;
  const dataCalculo = dates("data_calculo").reverse()[0] || null;

  // Compute resgate_total from custodia for this category
  // Get the most recent resgate_total (vencimento or fechamento date) from custodia
  const { data: custodiaResgateRows } = await supabase
    .from("custodia")
    .select("vencimento, codigo_custodia")
    .eq("categoria_id", categoriaId)
    .eq("user_id", userId);

  let resgateTotal: string | null = null;
  let hasActiveWithoutResgate = false;
  if (custodiaResgateRows && custodiaResgateRows.length > 0) {
    const indice = await indiceDeEncerramento(userId);
    const resgateDates: string[] = [];
    for (const row of custodiaResgateRows) {
      const rt = resgateTotalDeMovs(indice.get(String(row.codigo_custodia)) || [], row.vencimento);
      if (rt) {
        resgateDates.push(rt);
      } else {
        hasActiveWithoutResgate = true;
      }
    }
    if (hasActiveWithoutResgate) {
      resgateTotal = null;
    } else if (resgateDates.length > 0) {
      resgateDates.sort();
      resgateTotal = resgateDates[resgateDates.length - 1];
    }
  }

  // Status rules:
  // If data_referencia < data_inicio → "Não Iniciada"
  // If resgate_total > data_referencia → "Ativa"
  // Otherwise → "Encerrada"
  let status = "Ativa";
  if (dataInicio && refDate < dataInicio) {
    status = "Não Iniciada";
  } else if (resgateTotal && resgateTotal > refDate) {
    status = "Ativa";
  } else if (resgateTotal && resgateTotal <= refDate) {
    status = "Encerrada";
  }

  const carteiraData = {
    categoria_id: categoriaId,
    nome_carteira: categoriaNome,
    data_inicio: dataInicio,
    data_limite: dataLimite,
    resgate_total: resgateTotal,
    data_calculo: dataCalculo,
    status,
    user_id: userId,
  };

  // Chave por PORTFOLIO. Com a antiga (nome_carteira, user_id) o recalculo de um portfolio
  // sobrescrevia a linha "Renda Fixa" do outro. O portfolio_id vem do DEFAULT do banco (o
  // portfolio em uso), por isso nao aparece no objeto.
  await supabase.from("controle_de_carteiras").upsert(carteiraData, {
    onConflict: "portfolio_id,nome_carteira",
  });

  await syncCarteiraGeral(userId, refDate);
}

/** Recalculate the general "Investimentos" carteira */
export async function syncCarteiraGeral(userId: string, dataReferencia?: string) {
  const refDate = dataReferencia || new Date().toISOString().slice(0, 10);

  const { data: allCustodia } = await supabase
    .from("custodia")
    .select("data_inicio, data_limite, data_calculo, vencimento, codigo_custodia")
    .eq("user_id", userId);

  if (!allCustodia || allCustodia.length === 0) {
    await supabase
      .from("controle_de_carteiras")
      .delete()
      .eq("nome_carteira", "Investimentos")
      .eq("user_id", userId);
    return;
  }

  const dates = (field: string) =>
    allCustodia.map((r: any) => r[field]).filter(Boolean).sort();

  const dataInicio = dates("data_inicio")[0] || null;
  const dataLimite = dates("data_limite").reverse()[0] || null;
  const dataCalculo = dates("data_calculo").reverse()[0] || null;

  // Compute resgate_total across all custodia
  const resgateDates: string[] = [];
  let hasActiveWithoutResgate = false;
  const indiceGeral = await indiceDeEncerramento(userId);
  for (const row of allCustodia) {
    const rt = resgateTotalDeMovs(indiceGeral.get(String(row.codigo_custodia)) || [], row.vencimento);
    if (rt) {
      resgateDates.push(rt);
    } else {
      hasActiveWithoutResgate = true;
    }
  }
  let resgateTotal: string | null = null;
  if (hasActiveWithoutResgate) {
    resgateTotal = null;
  } else if (resgateDates.length > 0) {
    resgateDates.sort();
    resgateTotal = resgateDates[resgateDates.length - 1];
  }

  let status = "Ativa";
  if (dataInicio && refDate < dataInicio) {
    status = "Não Iniciada";
  } else if (resgateTotal && resgateTotal > refDate) {
    status = "Ativa";
  } else if (resgateTotal && resgateTotal <= refDate) {
    status = "Encerrada";
  }

  const { data: firstCat } = await supabase.from("categorias").select("id").limit(1);
  const catId = firstCat?.[0]?.id;
  if (!catId) return;

  const carteiraData = {
    categoria_id: catId,
    nome_carteira: "Investimentos",
    data_inicio: dataInicio,
    data_limite: dataLimite,
    resgate_total: resgateTotal,
    data_calculo: dataCalculo,
    status,
    user_id: userId,
  };

  await supabase.from("controle_de_carteiras").upsert(carteiraData, {
    onConflict: "portfolio_id,nome_carteira",
  });
}

/**
 * Reprocess all movimentações for a given codigo_custodia.
 * Updates preco_unitario on each movimentação:
 *   - Aplicação Inicial: keeps user-entered PU
 *   - Aplicação: uses Valor da Cota (1) before the application
 *   - Resgate/Resgate Total/Resgate Parcial: uses Valor da Cota (2)
 * Then syncs custodia and auto resgates.
 */
export async function reprocessMovimentacoesForCodigo(
  codigoCustodia: string,
  userId: string,
  categoriaId: string,
  dataReferencia?: string
) {
  const refDate = dataReferencia || new Date().toISOString().slice(0, 10);

  // 1. Delete auto movimentações for this codigo
  await supabase
    .from("movimentacoes")
    .delete()
    .eq("codigo_custodia", codigoCustodia)
    .eq("user_id", userId)
    .eq("origem", "automatico");

  // 2. Fetch all remaining manual movimentações ordered by date
  const { data: manualMovs } = await supabase
    .from("movimentacoes")
    .select("*")
    .eq("codigo_custodia", codigoCustodia)
    .eq("user_id", userId)
    .eq("origem", "manual")
    .order("data", { ascending: true })
    .order("created_at", { ascending: true });

  if (!manualMovs || manualMovs.length === 0) return;

  // 3. Fetch custodia base info from Aplicação Inicial
  const aplicacaoInicial = manualMovs.find(
    (m) => m.tipo_movimentacao === "Aplicação Inicial"
  ) || manualMovs[0];

  // Os parametros do motor tambem saem do cadastro quando ha titulo: e a mesma fonte que o
  // `syncCustodia` usa, para o reprocessamento nao calcular com termos diferentes dos que
  // ficam gravados na custodia.
  const tituloReproc = (aplicacaoInicial as any).titulo_id
    ? (await supabase
        .from("cadastro_de_titulos")
        .select("modalidade, indexador, taxa, vencimento, pagamento, preco_emissao")
        .eq("id", (aplicacaoInicial as any).titulo_id)
        .maybeSingle()).data as any
    : null;

  const baseInfo = {
    dataInicio: aplicacaoInicial.data,
    taxa: tituloReproc?.taxa || 0,
    modalidade: tituloReproc?.modalidade || "Prefixado",
    // PU de emissao e do titulo; o preco_unitario da movimentacao e o praticado na operacao.
    puInicial: (tituloReproc?.preco_emissao ?? aplicacaoInicial.preco_unitario) || 1000,
    pagamento: tituloReproc?.pagamento ?? null,
    vencimento: tituloReproc?.vencimento ?? null,
    // O indexador decide se o motor precisa da serie de CDI ou dos fatores de IPCA. Lendo da
    // movimentacao, depois da coluna sair, ele vinha undefined e o CDI deixava de ser buscado.
    indexador: tituloReproc?.indexador ?? null,
    produtoId: (aplicacaoInicial as { produto_id?: string | null }).produto_id ?? null,
  };

  const nomeProdutoReproc = await nomeDoProduto(baseInfo.produtoId);

  // 4. Get the full calendar range needed
  const lastDate = manualMovs[manualMovs.length - 1].data;
  const calEnd = baseInfo.vencimento && baseInfo.vencimento > lastDate ? baseInfo.vencimento : lastDate;

  const calendario = await calendarioEntre(baseInfo.dataInicio, calEnd > refDate ? calEnd : refDate);
  if (calendario.length === 0) return;

  // 5. Fetch CDI if needed
  const cdiRecordsReprocess = await fetchCdiIfNeeded(baseInfo.indexador, baseInfo.dataInicio, calEnd > refDate ? calEnd : refDate);

  // 6. For each movimentação, compute engine and update PU/Qty from calculator columns
  const atualizacoes: PromiseLike<void>[] = [];
  for (let i = 0; i < manualMovs.length; i++) {
    const mov = manualMovs[i];

    // Build movimentações list: for resgates include the current movement so
    // the engine computes qtdResgate2 correctly; for aplicações use only preceding.
    const isResgate = ["Resgate", "Resgate Parcial", "Resgate Total"].includes(mov.tipo_movimentacao);
    const precedingMovs = manualMovs
      .filter((m, idx) => isResgate ? idx <= i : idx < i)
      .map((m) => ({
        data: m.data,
        tipo_movimentacao: m.tipo_movimentacao,
        valor: Number(m.valor),
      }));

    const rows = calcularRendaFixaDiario({
      dataInicio: baseInfo.dataInicio,
      dataCalculo: mov.data,
      taxa: baseInfo.taxa,
      modalidade: baseInfo.modalidade,
      puInicial: baseInfo.puInicial,
      produtoNome: nomeProdutoReproc,
      calendario,
      movimentacoes: precedingMovs,
      dataResgateTotal: null,
      pagamento: baseInfo.pagamento,
      vencimento: baseInfo.vencimento,
      indexador: baseInfo.indexador,
      cdiRecords: cdiRecordsReprocess,
      ipcaFatores: await fatoresIpcaSeNecessario({
        indexador: baseInfo.indexador,
        vencimento: baseInfo.vencimento,
        calendario,
        dataInicio: baseInfo.dataInicio,
        produtoNome: nomeProdutoReproc,
      }),
    });

    const rowDia = rows.find((r) => r.data === mov.data);
    if (!rowDia) continue;

    const isAplicacao = ["Aplicação", "Aplicação Inicial"].includes(mov.tipo_movimentacao);
    const isNoVencimento = baseInfo.pagamento === "No Vencimento";
    const isResgateTotalMov = ["Resgate Total", "Resgate no Vencimento"].includes(mov.tipo_movimentacao);

    let newPU: number;
    let newQuantidade: number | null;

    if (isNoVencimento) {
      // Pagamento "No Vencimento": uses Preço Unitário and QTD Aplicação / QTD Resgate
      if (isAplicacao) {
        newPU = rowDia.precoUnitario;
        newQuantidade = rowDia.qtdAplicacaoPU > 0 ? rowDia.qtdAplicacaoPU : (newPU > 0 ? Number(mov.valor) / newPU : null);
      } else if (isResgateTotalMov) {
        // On resgate_total day: use QTD Resgate (2)
        newPU = rowDia.precoUnitario;
        newQuantidade = rowDia.qtdResgate2 > 0 ? rowDia.qtdResgate2 : (newPU > 0 ? Number(mov.valor) / newPU : null);
      } else {
        newPU = rowDia.precoUnitario;
        newQuantidade = rowDia.qtdResgatePU > 0 ? rowDia.qtdResgatePU : (newPU > 0 ? Number(mov.valor) / newPU : null);
      }
    } else {
      // Other pagamento types: uses PU Juros Periódicos and QTD Aplicação (2) / QTD Resgate (2)
      if (isAplicacao) {
        newPU = rowDia.puJurosPeriodicos;
        newQuantidade = rowDia.qtdAplicacao2 > 0 ? rowDia.qtdAplicacao2 : (newPU > 0 ? Number(mov.valor) / newPU : null);
      } else {
        newPU = rowDia.puJurosPeriodicos;
        newQuantidade = rowDia.qtdResgate2 > 0 ? rowDia.qtdResgate2 : (newPU > 0 ? Number(mov.valor) / newPU : null);
      }
    }

    // As gravacoes sao independentes entre si: disparar em serie custava uma ida
    // ao banco por movimentacao, e um titulo com 5 lancamentos pagava 5 latencias.
    // A copia em memoria acompanha o que vai para o banco: e ela que o
    // syncCustodia usa para montar quantidade e custo.
    mov.preco_unitario = newPU;
    mov.quantidade = newQuantidade;

    atualizacoes.push(
      supabase
        .from("movimentacoes")
        .update({ preco_unitario: newPU, quantidade: newQuantidade })
        .eq("id", mov.id)
        .then(() => undefined),
    );
  }

  await Promise.all(atualizacoes);

  // 6. Custodia a partir do que ja esta em memoria: as movimentacoes acabaram de
  // ser lidas e reescritas aqui, e as automaticas foram apagadas no passo 1.
  await syncCustodiaFromMovimentacao(aplicacaoInicial.id, refDate, {
    mov: aplicacaoInicial,
    categoriaNome: await nomeDaCategoria(categoriaId),
    todasMovs: manualMovs,
    semAutomaticos: true,
  });
}

/** Full sync: reprocess all movimentações for the codigo and update custodia + carteiras */
export async function fullSyncAfterMovimentacao(
  movimentacaoId: string | null,
  categoriaId: string,
  userId: string,
  dataReferencia?: string
) {
  if (movimentacaoId) {
    // Get the codigo_custodia for this movimentação
    const { data: mov } = await supabase
      .from("movimentacoes")
      .select("codigo_custodia, fundo_id, moeda, acao_id")
      .eq("id", movimentacaoId)
      .single();

    // Moeda tem motor proprio: saldo em moeda x cotacao do dia.
    if ((mov as any)?.moeda && mov?.codigo_custodia) {
      await syncCustodiaMoeda(mov.codigo_custodia, userId, dataReferencia);
      await syncControleCarteiras(categoriaId, userId, dataReferencia);
      return;
    }

    // Acao tem motor proprio: quantidade x preco de fechamento, com desdobramento aplicado.
    if ((mov as any)?.acao_id && mov?.codigo_custodia) {
      await syncCustodiaAcao(mov.codigo_custodia, userId, dataReferencia);
      await syncControleCarteiras(categoriaId, userId, dataReferencia);
      return;
    }

    // Fundo tem motor proprio: a custodia sai do saldo de cotas, nao do
    // reprocessamento de PU da renda fixa.
    if (mov?.fundo_id && mov?.codigo_custodia) {
      await syncCustodiaFundo(mov.codigo_custodia, userId, dataReferencia);
      await syncControleCarteiras(categoriaId, userId, dataReferencia);
      return;
    }

    if (mov?.codigo_custodia) {
      await reprocessMovimentacoesForCodigo(mov.codigo_custodia, userId, categoriaId, dataReferencia);
    } else {
      await syncCustodiaFromMovimentacao(movimentacaoId, dataReferencia);
    }
  }
  await syncControleCarteiras(categoriaId, userId, dataReferencia);
}

/** Full sync after deleting a movimentacao */
export async function fullSyncAfterDelete(
  codigoCustodia: string | null,
  categoriaId: string,
  userId: string,
  dataReferencia?: string
) {
  if (codigoCustodia) {
    // Check if there are remaining movimentações for this codigo
    const { data: remaining } = await supabase
      .from("movimentacoes")
      .select("id, fundo_id, moeda, acao_id")
      .eq("codigo_custodia", codigoCustodia)
      .eq("user_id", userId)
      .limit(1);

    if (remaining && remaining.length > 0 && (remaining[0] as any).moeda) {
      await syncCustodiaMoeda(codigoCustodia, userId, dataReferencia);
      await syncControleCarteiras(categoriaId, userId, dataReferencia);
      return;
    }

    if (remaining && remaining.length > 0 && (remaining[0] as any).acao_id) {
      await syncCustodiaAcao(codigoCustodia, userId, dataReferencia);
      await syncControleCarteiras(categoriaId, userId, dataReferencia);
      return;
    }

    if (remaining && remaining.length > 0 && (remaining[0] as any).fundo_id) {
      await syncCustodiaFundo(codigoCustodia, userId, dataReferencia);
      await syncControleCarteiras(categoriaId, userId, dataReferencia);
      return;
    }

    if (remaining && remaining.length > 0) {
      // Reprocess all remaining movements
      await reprocessMovimentacoesForCodigo(codigoCustodia, userId, categoriaId, dataReferencia);
    } else {
      // No remaining movements — delete custodia
      await supabase
        .from("custodia")
        .delete()
        .eq("codigo_custodia", codigoCustodia)
        .eq("user_id", userId);
    }
  }
  await syncControleCarteiras(categoriaId, userId, dataReferencia);
}

/** Guard to prevent concurrent full recalculations */
let _isRecalculating = false;

/** Recalcula custodia e controle_de_carteiras do usuario para uma nova data de referencia.
 *
 *  Reconstrutivo, NAO destrutivo-primeiro: cada codigo_custodia e reconstruido no
 *  lugar e so no fim somem as custodias que nao foram reconstruidas. A versao
 *  anterior apagava tudo antes de recalcular, entao qualquer interrupcao no meio
 *  (aba fechada, navegacao, erro em um titulo) deixava o dashboard vazio - foi o
 *  que aconteceu em 27/08/2026.
 *
 *  Cada categoria vai para o SEU motor: fundo pelo saldo de cotas, moeda pelo
 *  saldo em moeda, renda fixa pelo reprocessamento de PU. Sem esse desvio, fundos
 *  e moedas eram simplesmente descartados na reconstrucao.
 */
export async function recalculateAllForDataReferencia(userId: string, dataReferencia: string) {
  if (_isRecalculating) {
    console.warn("recalculateAllForDataReferencia: already in progress, skipping");
    return;
  }
  _isRecalculating = true;
  limparCacheDeSeries();

  try {
    // 1. Movimentacoes automaticas sao derivadas: sempre refeitas.
    await supabase
      .from("movimentacoes")
      .delete()
      .eq("user_id", userId)
      .eq("origem", "automatico");

    // 2. Todas as movimentacoes, em ordem cronologica.
    const manualMovs = await fetchAllRows((de, ate) => supabase
      .from("movimentacoes")
      .select("id, categoria_id, codigo_custodia, fundo_id, moeda, acao_id")
      .eq("user_id", userId)
      .order("data", { ascending: true })
      .order("created_at", { ascending: true })
      .range(de, ate));

    if (!manualMovs || manualMovs.length === 0) return;

    // Carrega calendario e CDI uma vez, ANTES do paralelo: sem isto os primeiros
    // titulos do lote disparariam a mesma carga simultaneamente.
    await carregarSeries();

    // 3. Um passe por codigo_custodia, cada um no motor da sua categoria.
    const processedCodigos = new Set<string>();
    const categoriaIds = new Set<string>();
    const aReconstruir: { code: string; categoriaId: string; fundo: boolean; moeda: boolean; acao: boolean }[] = [];

    for (const mov of manualMovs as any[]) {
      categoriaIds.add(mov.categoria_id);
      const code = mov.codigo_custodia;
      if (code == null || processedCodigos.has(String(code))) continue;
      processedCodigos.add(String(code));
      aReconstruir.push({
        code: String(code),
        categoriaId: mov.categoria_id,
        fundo: !!mov.fundo_id,
        moeda: !!mov.moeda,
        acao: !!mov.acao_id,
      });
    }

    // Titulos sao independentes entre si: cada um so le e grava as proprias
    // linhas. Em serie, a carteira inteira pagava a latencia de um por vez -
    // era o que sobrava da demora ao trocar a data. As series de mercado ja
    // estao em memoria (carregarSeries), entao o paralelo nao multiplica leitura.
    const LOTE = 6;
    for (let i = 0; i < aReconstruir.length; i += LOTE) {
      await Promise.all(aReconstruir.slice(i, i + LOTE).map(async (item) => {
        try {
          if (item.fundo) {
            await syncCustodiaFundo(item.code, userId, dataReferencia);
          } else if (item.moeda) {
            await syncCustodiaMoeda(item.code, userId, dataReferencia);
          } else if (item.acao) {
            await syncCustodiaAcao(item.code, userId, dataReferencia);
          } else {
            await reprocessMovimentacoesForCodigo(item.code, userId, item.categoriaId, dataReferencia);
          }
        } catch (e) {
          // Um titulo com problema nao pode levar o resto da carteira junto.
          console.error(`recalculo: falha no codigo ${item.code}`, e);
        }
      }));
    }

    // 4. Custodia que nao foi reconstruida nao existe mais (movimentacoes apagadas).
    //
    // "Nao foi reconstruida" so condena a custodia que NASCE de movimentacao, que
    // ate 2026 eram todas. A de valor cadastrado nao tem nenhuma: a posicao dela e
    // a propria lista de `valores_de_posicao`, digitada a mao. Sem a ressalva
    // abaixo este delete a varria a cada recalculo - e o recalculo roda a cada
    // troca de data de referencia, entao bastava o Daniel conferir outro dia para
    // perder o cadastro. O `on delete cascade` levava os valores junto, de modo
    // que nem o rastro ficava: a lamina voltava a zero sem nenhum erro na tela.
    //
    // A trava de opcoes de balcao de 2026 foi apagada assim tres vezes antes de
    // alguem reparar. Protege-se pelo DADO (tem valor cadastrado), nao pela engine
    // do produto: o proximo produto sem movimentacao ja nasce coberto.
    if (processedCodigos.size > 0) {
      const protegidos = new Set(processedCodigos);

      const valores = await fetchAllRows((de, ate) => supabase
        .from("valores_de_posicao")
        .select("custodia_id")
        .eq("user_id", userId)
        .range(de, ate));
      const comValor = Array.from(new Set((valores ?? []).map((v: any) => v.custodia_id)));
      if (comValor.length > 0) {
        const { data: custodias } = await supabase
          .from("custodia")
          .select("codigo_custodia")
          .eq("user_id", userId)
          .in("id", comValor);
        for (const c of (custodias ?? []) as any[]) {
          if (c.codigo_custodia != null) protegidos.add(String(c.codigo_custodia));
        }
      }

      const lista = Array.from(protegidos).map((c) => `"${c}"`).join(",");
      await supabase
        .from("custodia")
        .delete()
        .eq("user_id", userId)
        .not("codigo_custodia", "in", `(${lista})`);
    }

    // 6. Sync controle_de_carteiras for each category
    for (const catId of categoriaIds) {
      await syncControleCarteiras(catId, userId, dataReferencia);
    }

    // 7. Sync carteira geral ("Investimentos")
    await syncCarteiraGeral(userId, dataReferencia);
  } finally {
    _isRecalculating = false;
  }
}

// ── Fundos de Investimentos ──

/**
 * Reconstroi a custodia de um fundo a partir das suas movimentacoes.
 *
 * Fundo nao tem taxa nem vencimento: a posicao e saldo de cotas x cota do dia.
 * Aqui so consolidamos o que a movimentacao carrega (quantidade de cotas e
 * valor), completando a quantidade pela cota da data de cotizacao quando o
 * usuario nao informou. O custo segue a convencao do Gorila: resgate baixa
 * quantidade resgatada x custo medio, e zera junto com a posicao.
 */
export async function syncCustodiaFundo(
  codigoCustodia: string | number,
  userId: string,
  dataReferencia?: string
) {
  const refDate = dataReferencia || new Date().toISOString().slice(0, 10);
  const codigo = String(codigoCustodia);

  const { data: movs } = await supabase
    .from("movimentacoes")
    .select("*")
    .eq("codigo_custodia", codigo)
    .eq("user_id", userId)
    .order("data", { ascending: true })
    .order("created_at", { ascending: true });

  const { data: custodiaExistente } = await supabase
    .from("custodia")
    .select("id")
    .eq("codigo_custodia", codigo)
    .eq("user_id", userId)
    .maybeSingle();

  if (!movs || movs.length === 0) {
    if (custodiaExistente) {
      await supabase.from("custodia").delete().eq("id", custodiaExistente.id);
    }
    return;
  }

  const primeira = movs[0] as any;
  // Desde 12/09/2026 a posicao tem um fundo so: a migracao para outro fundo fecha esta posicao e
  // abre (ou soma) a do fundo novo.
  const fundoId: string | null = (movs as any[]).find((m) => m.fundo_id)?.fundo_id ?? null;
  if (!fundoId) return;

  const cotas: { data: string; valor_cota: number }[] = [];
  // Paginado: a serie passa das 1000 linhas que o PostgREST devolve, e o corte e silencioso.
  for (let de = 0; ; de += 1000) {
    const { data: pagina } = await supabase
      .from("cotas_fundos")
      .select("data, valor_cota")
      .eq("fundo_id", fundoId)
      .order("data")
      .range(de, de + 999);
    cotas.push(...((pagina || []) as any[]).map((c) => ({ data: c.data, valor_cota: Number(c.valor_cota) })));
    if (!pagina || pagina.length < 1000) break;
  }

  /** Ultima cota divulgada ate a data (fundo nao divulga em dia sem movimento). */
  const cotaEm = (dataISO: string): number | null => {
    let achada: number | null = null;
    for (const c of cotas) {
      if (c.data > dataISO) break;
      achada = c.valor_cota;
    }
    return achada;
  };

  const ENTRADAS = ["Aplicação", "Aplicação Inicial", TIPO_MIGRACAO_ENTRADA];

  // "Resgate Total" e "Migração (saída)" acompanham o historico (Daniel, 12/09/2026): movimentacao
  // anterior a eles que entra, muda ou sai reescreve a quantidade (saldo exato do dia) e o valor
  // (quantidade x cota), e a posicao segue zerada no fechamento. Toda gravacao e exclusao de fundo
  // passa por aqui. A entrada da migracao, na posicao do fundo novo, acompanha a saida pelo fator.
  const posicoesARefazer = new Set<string>();
  for (const a of ajustarMovimentosDerivados(movs as any[], cotaEm)) {
    await supabase
      .from("movimentacoes")
      .update({ quantidade: a.quantidade, valor: a.valor, preco_unitario: a.preco_unitario })
      .eq("id", a.id);
    const alvo = (movs as any[]).find((x) => x.id === a.id);
    if (alvo) {
      alvo.quantidade = a.quantidade;
      alvo.valor = a.valor;
      alvo.preco_unitario = a.preco_unitario;
    }
    if (alvo?.tipo_movimentacao === TIPO_MIGRACAO_SAIDA && alvo.transferencia_id) {
      const { data: entrada } = await supabase
        .from("movimentacoes")
        .select("id, codigo_custodia, fator_conversao")
        .eq("user_id", userId)
        .eq("transferencia_id", alvo.transferencia_id)
        .eq("tipo_movimentacao", TIPO_MIGRACAO_ENTRADA)
        .maybeSingle();
      if (entrada) {
        const nova = entradaDaMigracao(a, Number(entrada.fator_conversao) || 1);
        await supabase.from("movimentacoes").update({ quantidade: nova.quantidade, valor: nova.valor }).eq("id", entrada.id);
        if (entrada.codigo_custodia && String(entrada.codigo_custodia) !== codigo) posicoesARefazer.add(String(entrada.codigo_custodia));
      }
    }
  }

  let saldoCotas = 0;
  let custo = 0;
  let dataZerou: string | null = null;

  // Mesma ordem do saldo da boleta: no mesmo dia, o "Resgate Total" por ultimo.
  for (const m of ordenarMovimentosDeFundo(movs as any[])) {
    const dataCot = m.data_cotizacao || m.data;
    let qtd = m.quantidade != null ? Number(m.quantidade) : null;
    const cota = cotaEm(dataCot);

    if (qtd == null && cota) {
      qtd = Number(m.valor) / cota;
      await supabase
        .from("movimentacoes")
        .update({ quantidade: qtd, preco_unitario: cota })
        .eq("id", m.id);
    }
    if (qtd == null) continue;

    if (ENTRADAS.includes(m.tipo_movimentacao)) {
      saldoCotas += qtd;
      custo += Number(m.valor);
      dataZerou = null;
    } else {
      const custoMedio = saldoCotas > 0 ? custo / saldoCotas : 0;
      saldoCotas -= qtd;
      custo -= custoMedio * qtd;
      if (saldoCotas <= 1e-8) {
        saldoCotas = 0;
        custo = 0;
        dataZerou = m.data;
      }
    }
  }

  const dataCalculo = dataZerou && dataZerou < refDate ? dataZerou : refDate;
  const dados = {
    user_id: userId,
    codigo_custodia: codigo,
    categoria_id: primeira.categoria_id,
    produto_id: primeira.produto_id,
    fundo_id: fundoId,
    instituicao_id: primeira.instituicao_id,
    nome: primeira.nome_ativo,
    tipo_movimentacao: "Aplicação",
    valor_investido: Math.round(custo * 100) / 100,
    quantidade: saldoCotas,
    preco_unitario: cotaEm(dataCalculo),
    data_inicio: primeira.data,
    data_calculo: dataCalculo,
    resgate_total: dataZerou,
    alocacao_patrimonial: "Pós Fixado",
  };

  if (custodiaExistente) {
    await supabase.from("custodia").update(dados).eq("id", custodiaExistente.id);
  } else {
    await supabase.from("custodia").insert(dados);
  }

  // Posicoes do fundo novo cuja entrada de migracao mudou junto com esta.
  for (const outra of posicoesARefazer) {
    await syncCustodiaFundo(outra, userId, dataReferencia);
  }
}

// ââ Moedas ââ

const TABELA_COTACAO: Record<string, string> = {
  USD: "historico_dolar",
  EUR: "historico_euro",
};

/**
 * Reconstroi a custodia de uma posicao em moeda estrangeira.
 *
 * E o mesmo desenho do fundo (saldo x preco do dia), com a cotacao de venda do
 * Banco Central no lugar da cota. Compra soma saldo e custo; venda baixa
 * quantidade x custo medio e zera a posicao quando o saldo acaba.
 */
export async function syncCustodiaMoeda(
  codigoCustodia: string | number,
  userId: string,
  dataReferencia?: string
) {
  const refDate = dataReferencia || new Date().toISOString().slice(0, 10);
  const codigo = String(codigoCustodia);

  const { data: movs } = await supabase
    .from("movimentacoes")
    .select("*")
    .eq("codigo_custodia", codigo)
    .eq("user_id", userId)
    .order("data", { ascending: true })
    .order("created_at", { ascending: true });

  const { data: custodiaExistente } = await supabase
    .from("custodia")
    .select("id")
    .eq("codigo_custodia", codigo)
    .eq("user_id", userId)
    .maybeSingle();

  if (!movs || movs.length === 0) {
    if (custodiaExistente) await supabase.from("custodia").delete().eq("id", custodiaExistente.id);
    return;
  }

  const primeira = movs[0] as any;
  const moeda = (movs.find((m: any) => m.moeda) as any)?.moeda;
  const tabela = TABELA_COTACAO[moeda];
  if (!moeda || !tabela) return;

  const { data: cotacoes } = await supabase
    .from(tabela as any)
    .select("data, cotacao_venda")
    .order("data");

  const cotacaoEm = (dataISO: string): number | null => {
    let achada: number | null = null;
    for (const c of (cotacoes || []) as any[]) {
      if (c.data > dataISO) break;
      achada = Number(c.cotacao_venda);
    }
    return achada;
  };

  const COMPRAS = ["Compra", "Aplicação", "Aplicação Inicial"];

  let saldo = 0;
  let custo = 0;
  let dataZerou: string | null = null;

  for (const m of movs as any[]) {
    const cot = cotacaoEm(m.data);
    let qtd = m.quantidade != null ? Number(m.quantidade) : null;
    if (qtd == null && cot) {
      qtd = Number(m.valor) / cot;
      await supabase.from("movimentacoes")
        .update({ quantidade: qtd, preco_unitario: cot })
        .eq("id", m.id);
    }
    if (qtd == null) continue;

    if (COMPRAS.includes(m.tipo_movimentacao)) {
      saldo += qtd;
      custo += Number(m.valor);
      dataZerou = null;
    } else {
      const custoMedio = saldo > 0 ? custo / saldo : 0;
      saldo -= qtd;
      custo -= custoMedio * qtd;
      if (saldo <= 1e-8) { saldo = 0; custo = 0; dataZerou = m.data; }
    }
  }

  const dataCalculo = dataZerou && dataZerou < refDate ? dataZerou : refDate;
  const dados = {
    user_id: userId,
    codigo_custodia: codigo,
    categoria_id: primeira.categoria_id,
    produto_id: primeira.produto_id,
    instituicao_id: primeira.instituicao_id,
    moeda,
    nome: primeira.nome_ativo,
    tipo_movimentacao: "Compra",
    valor_investido: Math.round(custo * 100) / 100,
    quantidade: saldo,
    preco_unitario: cotacaoEm(dataCalculo),
    data_inicio: primeira.data,
    data_calculo: dataCalculo,
    resgate_total: dataZerou,
    alocacao_patrimonial: "Câmbio",
  };

  if (custodiaExistente) {
    await supabase.from("custodia").update(dados).eq("id", custodiaExistente.id);
  } else {
    await supabase.from("custodia").insert(dados);
  }
}


/**
 * Custodia de uma posicao em acoes.
 *
 * Espelha `syncCustodiaMoeda`: percorre as movimentacoes acumulando quantidade e custo medio,
 * e grava o retrato. O que muda e a fonte do preco (`cotacoes_acoes`) e o DESDOBRAMENTO: a
 * quantidade guardada aqui e a de HOJE, entao uma compra anterior a um split 2:1 entra
 * valendo o dobro de acoes - do contrario a custodia mostraria metade do que o investidor tem.
 */
export async function syncCustodiaAcao(
  codigoCustodia: string | number,
  userId: string,
  dataReferencia?: string
) {
  const refDate = dataReferencia || new Date().toISOString().slice(0, 10);
  const codigo = String(codigoCustodia);

  const { data: movs } = await supabase
    .from("movimentacoes")
    .select("*")
    .eq("codigo_custodia", codigo)
    .eq("user_id", userId)
    .order("data", { ascending: true })
    .order("created_at", { ascending: true });

  const { data: custodiaExistente } = await supabase
    .from("custodia")
    .select("id")
    .eq("codigo_custodia", codigo)
    .eq("user_id", userId)
    .maybeSingle();

  if (!movs || movs.length === 0) {
    if (custodiaExistente) await supabase.from("custodia").delete().eq("id", custodiaExistente.id);
    return;
  }

  const primeira = movs[0] as any;
  const acaoId = (movs.find((m: any) => m.acao_id) as any)?.acao_id;
  if (!acaoId) return;

  const { data: papel } = await supabase
    .from("cadastro_de_acoes")
    .select("ticker")
    .eq("id", acaoId)
    .maybeSingle();
  const ticker = (papel as any)?.ticker;
  if (!ticker) return;

  const [{ data: precos }, { data: eventos }] = await Promise.all([
    supabase.from("cotacoes_acoes").select("data, fechamento").eq("ticker", ticker).order("data"),
    supabase.from("eventos_corporativos_acoes").select("fator, data_ex").eq("ticker", ticker),
  ]);

  const precoEm = (dataISO: string): number | null => {
    let achado: number | null = null;
    for (const c of (precos || []) as any[]) {
      if (c.data > dataISO) break;
      achado = Number(c.fechamento);
    }
    return achado;
  };

  /** Fator que leva uma quantidade da data `d` para unidades de hoje. */
  const fatorDesde = (d: string) =>
    ((eventos || []) as any[]).reduce(
      (f, e) => (e.data_ex && e.data_ex > d ? f * Number(e.fator) : f), 1);

  const COMPRAS = ["Compra", "Aplicação", "Aplicação Inicial"];

  let saldo = 0;
  let custo = 0;
  let dataZerou: string | null = null;

  for (const m of movs as any[]) {
    const preco = precoEm(m.data);
    let qtd = m.quantidade != null ? Number(m.quantidade) : null;
    if (qtd == null && preco) {
      qtd = Number(m.valor) / preco;
      await supabase.from("movimentacoes")
        .update({ quantidade: qtd, preco_unitario: preco })
        .eq("id", m.id);
    }
    if (qtd == null) continue;

    const qtdHoje = qtd * fatorDesde(m.data);

    if (COMPRAS.includes(m.tipo_movimentacao)) {
      saldo += qtdHoje;
      custo += Number(m.valor);
      dataZerou = null;
    } else {
      const custoMedio = saldo > 0 ? custo / saldo : 0;
      saldo -= qtdHoje;
      custo -= custoMedio * qtdHoje;
      if (saldo <= 1e-8) { saldo = 0; custo = 0; dataZerou = m.data; }
    }
  }

  const dataCalculo = dataZerou && dataZerou < refDate ? dataZerou : refDate;
  const dados = {
    user_id: userId,
    codigo_custodia: codigo,
    categoria_id: primeira.categoria_id,
    produto_id: primeira.produto_id,
    acao_id: acaoId,
    instituicao_id: primeira.instituicao_id,
    nome: primeira.nome_ativo,
    tipo_movimentacao: "Compra",
    valor_investido: Math.round(custo * 100) / 100,
    quantidade: saldo,
    preco_unitario: precoEm(dataCalculo),
    data_inicio: primeira.data,
    data_calculo: dataCalculo,
    resgate_total: dataZerou,
    modalidade: "Ações",
    alocacao_patrimonial: "Renda Variável",
    multiplicador: "Renda Variável",
  };

  if (custodiaExistente) {
    await supabase.from("custodia").update(dados).eq("id", custodiaExistente.id);
  } else {
    await supabase.from("custodia").insert(dados);
  }
}
