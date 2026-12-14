/**
 * Motor de posição em título público do Tesouro Direto (engine TESOURO_DIRETO).
 *
 * Uma posição no Tesouro é quantidade de títulos x PU do dia - a mesma matemática do fundo,
 * trocando cota por PU e aplicação/resgate por compra/venda. Por isso este motor NÃO
 * reimplementa a conta: traduz a operação e chama o motor de fundo, igual ao `cambioEngine`.
 * Duplicar a lógica é como as cópias divergiram antes neste projeto.
 *
 * **Só serve para papel comprado no primário**, pelo próprio Tesouro Direto, que é o que o
 * Tesouro Transparente publica. Papel de secundário não tem PU publicado e vai na curva, pelo
 * `ipcaEngine` / `rendaFixaEngine` com a taxa do negócio (Daniel, 14/12/2026).
 *
 * Não faz taxa de custódia da B3 nem IR: a tela mostra o bruto, como nas demais carteiras.
 */
import {
  calcularFundoDiario, fundoRowsToDailyRows, type FundoDailyRow,
} from "./fundoEngine";
import type { DailyRow } from "./rendaFixaEngine";

const COMPRAS = new Set(["Compra", "Aplicação", "Aplicação Inicial"]);
const VENDAS = new Set(["Venda", "Resgate", "Resgate Total"]);

export interface TesouroMovimentacao {
  data: string;
  tipo: string;
  /** Valor em reais da operação. */
  valor: number;
  /** Quantidade de títulos; em branco, derivada pelo PU do dia. */
  quantidade?: number | null;
  data_cotizacao?: string | null;
}

export interface TesouroEngineInput {
  dataInicio: string;
  /** Teto do cálculo. Quem corta no vencimento é o chamador, via `src/lib/periodo.ts`. */
  dataCalculo: string;
  calendario: { data: string; dia_util: boolean }[];
  /**
   * Série do papel: um PU por dia útil.
   *
   * Passe o **PU de venda** (`precos_tesouro_direto.pu_venda`), que é quanto o Tesouro paga
   * na recompra - o dinheiro que a posição vale hoje. O `pu_compra` é o lado em que se
   * entra, sempre mais caro: usá-lo na marcação infla a carteira pelo spread, que em
   * 11/12/2026 era 0,33% no IPCA+ 2029.
   */
  precos: { data: string; pu: number }[];
  movimentacoes: TesouroMovimentacao[];
}

/** Linha diária da posição em título público. Nomes em termos de Tesouro. */
export interface TesouroDailyRow {
  data: string;
  diaUtil: boolean;
  pu: number;
  variacaoPuPct: number;
  compras: number;
  qtdComprada: number;
  vendas: number;
  qtdVendida: number;
  saldoTitulos: number;
  saldoBruto: number;
  custoMedio: number;
  valorInvestido: number;
  ganhoDiario: number;
  ganhoAcumulado: number;
  rentDiariaPct: number;
  rentabilidadeAcumuladaPct: number;
  rentabilidadeAcumuladaMWPct: number;
  puEstimado: boolean;
}

const traduzir = (r: FundoDailyRow): TesouroDailyRow => ({
  data: r.data,
  diaUtil: r.diaUtil,
  pu: r.valorCota,
  variacaoPuPct: r.variacaoCotaPct,
  compras: r.aplicacoes,
  qtdComprada: r.qtdCotasCompra,
  vendas: r.resgatesBrutos,
  qtdVendida: r.qtdCotasResgate,
  saldoTitulos: r.saldoCotas,
  saldoBruto: r.saldoBruto,
  custoMedio: r.custoMedioCota,
  valorInvestido: r.valorInvestido,
  ganhoDiario: r.ganhoDiario,
  ganhoAcumulado: r.ganhoAcumulado,
  rentDiariaPct: r.rentDiariaPct,
  rentabilidadeAcumuladaPct: r.rentabilidadeAcumuladaPct,
  rentabilidadeAcumuladaMWPct: r.rentabilidadeAcumuladaMWPct,
  puEstimado: r.cotaEstimada,
});

export function calcularTesouroDiario(input: TesouroEngineInput): TesouroDailyRow[] {
  const rows = calcularFundoDiario({
    dataInicio: input.dataInicio,
    dataCalculo: input.dataCalculo,
    calendario: input.calendario,
    cotas: input.precos.map((p) => ({ data: p.data, valor_cota: p.pu })),
    movimentacoes: input.movimentacoes
      .filter((m) => COMPRAS.has(m.tipo) || VENDAS.has(m.tipo))
      .map((m) => ({
        data: m.data,
        tipo: COMPRAS.has(m.tipo) ? "Aplicação" : "Resgate",
        valor: m.valor,
        qtd_cotas: m.quantidade ?? null,
        data_cotizacao: m.data_cotizacao ?? null,
      })),
    // O Tesouro Direto liquida em D+1, mas a POSICAO ja conta no dia da operacao: a
    // quantidade de titulos entra na carteira na data da compra, nao na liquidacao.
    fundo: { dias_cotizacao_aplicacao: 0, dias_cotizacao_resgate: 0 },
  });
  return rows.map(traduzir);
}

/** Linhas no formato que o motor de carteira consolida. */
export function tesouroRowsToDailyRows(rows: TesouroDailyRow[]): DailyRow[] {
  return fundoRowsToDailyRows(
    rows.map((r) => ({
      data: r.data,
      diaUtil: r.diaUtil,
      valorCota: r.pu,
      variacaoCotaPct: r.variacaoPuPct,
      aplicacoes: r.compras,
      qtdCotasCompra: r.qtdComprada,
      resgatesBrutos: r.vendas,
      qtdCotasResgate: r.qtdVendida,
      saldoCotas: r.saldoTitulos,
      saldoBruto: r.saldoBruto,
      baseMW: 0,
      valorInvestido: r.valorInvestido,
      custoMedioCota: r.custoMedio,
      ganhoDiario: r.ganhoDiario,
      ganhoAcumulado: r.ganhoAcumulado,
      rentDiariaPct: r.rentDiariaPct,
      rentabilidadeAcumuladaPct: r.rentabilidadeAcumuladaPct,
      rentDiariaMWPct: 0,
      rentabilidadeAcumuladaMWPct: r.rentabilidadeAcumuladaMWPct,
      cotaEstimada: r.puEstimado,
    })),
  );
}

export default { calcularTesouroDiario, tesouroRowsToDailyRows };
