/**
 * O motor de valor cadastrado, medido nas duas estruturas de opções de balcão de 23/02/2026.
 *
 * Os números vêm do XLS "Posição Detalhada Histórica" da XP de 28/02 e 31/03/2026, que traz o
 * detalhe que a tela da corretora esconde (ela expande a classe Derivativos de Balcão vazia):
 *
 *   PUT  KLBN11 strike 21,21,  1.300, venc 22/05/2026 -> R$ 520,00 (fev) e R$ 2.665,00 (mar)
 *   CALL KLBN11 strike 21,21, -1.300 -> R$ 0,00
 *   PUT  MELI34 strike 93,56,    300 -> R$ 0,00
 *   CALL MELI34 strike 93,56,   -300 -> R$ 0,00
 *
 * Put comprada e call vendida no MESMO strike sobre a quantidade exata de ações em carteira é
 * uma venda a termo sintética: trava o preço de venda. Montada a custo zero - os quatro
 * prêmios de 23/02 se anulam dois a dois (673,56 e 1.092,64, entrando e saindo no mesmo dia).
 */
import { describe, it, expect } from "vitest";
import {
  calcularValorCadastradoDiario, valorCadastradoRowsToDailyRows,
} from "./valorCadastradoEngine";

/** Calendário corrido de 2026 com fim de semana fora dos dias úteis. */
function calendario(de: string, ate: string) {
  const out: { data: string; dia_util: boolean }[] = [];
  const d = new Date(de + "T12:00:00Z");
  const fim = new Date(ate + "T12:00:00Z");
  while (d <= fim) {
    const dow = d.getUTCDay();
    out.push({ data: d.toISOString().slice(0, 10), dia_util: dow !== 0 && dow !== 6 });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const VALORES = [
  { data: "2026-02-23", valor: 0 },
  { data: "2026-02-28", valor: 520 },
  { data: "2026-03-31", valor: 2665 },
  { data: "2026-04-30", valor: 0 },
];

const rodar = (ate: string) =>
  calcularValorCadastradoDiario({
    dataInicio: "2026-02-23",
    dataCalculo: ate,
    calendario: calendario("2026-02-23", ate),
    valores: VALORES,
    movimentacoes: [{ data: "2026-02-23", tipo: "Compra", valor: 0 }],
  });

const em = (rows: ReturnType<typeof rodar>, data: string) => rows.find((r) => r.data === data)!;

describe("valorCadastradoEngine", () => {
  it("fecha fevereiro e março nos valores que a XP publicou", () => {
    const rows = rodar("2026-04-30");
    expect(em(rows, "2026-02-28").valor).toBe(520);
    expect(em(rows, "2026-03-31").valor).toBe(2665);
  });

  it("repete o último valor entre as datas cadastradas, sem interpolar", () => {
    const rows = rodar("2026-04-30");
    // Entre 28/02 e 31/03 o valor é o de 28/02 em todos os dias, inclusive na véspera.
    expect(em(rows, "2026-03-01").valor).toBe(520);
    expect(em(rows, "2026-03-15").valor).toBe(520);
    expect(em(rows, "2026-03-30").valor).toBe(520);
    expect(em(rows, "2026-03-30").repetido).toBe(true);
    expect(em(rows, "2026-03-31").repetido).toBe(false);
  });

  it("não vale nada antes do primeiro valor cadastrado", () => {
    const rows = calcularValorCadastradoDiario({
      dataInicio: "2026-02-01",
      dataCalculo: "2026-02-28",
      calendario: calendario("2026-02-01", "2026-02-28"),
      valores: VALORES,
    });
    expect(em(rows, "2026-02-02").valor).toBe(0);
    expect(em(rows, "2026-02-22").valor).toBe(0);
    expect(em(rows, "2026-02-28").valor).toBe(520);
  });

  it("estrutura de custo zero: o ganho é o valor inteiro, sem dividir por zero", () => {
    const rows = rodar("2026-03-31");
    const f = em(rows, "2026-02-28");
    expect(f.ganhoDiario).toBe(520);
    expect(f.ganhoAcumulado).toBe(520);
    // Base zero na véspera: percentual fica em zero, e nunca Infinity ou NaN.
    expect(f.rentDiariaPct).toBe(0);
    expect(Number.isFinite(f.rentabilidadeAcumuladaPct)).toBe(true);
    expect(em(rows, "2026-03-31").ganhoAcumulado).toBe(2665);
  });

  it("ganho sem base torna o percentual indefinido, e não -100%", () => {
    // A armadilha: o ganho de +2.665 não entra no percentual (base zero na véspera), mas a
    // queda de -2.665 entraria com base cheia. Compondo os dois, a posição fechava o período
    // com ganho de R$ 0,00 e -100,00% de rentabilidade.
    const rows = rodar("2026-04-30");
    const fim = em(rows, "2026-04-30");
    expect(fim.ganhoAcumulado).toBe(0);
    expect(fim.semBase).toBe(true);
    expect(fim.rentabilidadeAcumuladaPct).toBe(0);
    // Vale para a série inteira, não só para o último dia.
    expect(rows.every((r) => r.semBase && r.rentDiariaPct === 0)).toBe(true);
  });

  it("posição com custo de verdade mantém o percentual", () => {
    const rows = calcularValorCadastradoDiario({
      dataInicio: "2026-02-23",
      dataCalculo: "2026-02-27",
      calendario: calendario("2026-02-23", "2026-02-27"),
      valores: [{ data: "2026-02-24", valor: 1000 }, { data: "2026-02-26", valor: 1500 }],
      movimentacoes: [{ data: "2026-02-24", tipo: "Compra", valor: 1000 }],
    });
    const fim = em(rows, "2026-02-27");
    expect(fim.semBase).toBe(false);
    expect(fim.rentabilidadeAcumuladaPct).toBeCloseTo(0.5, 10);
  });

  it("a estrutura zerada em abril devolve todo o ganho acumulado", () => {
    const rows = rodar("2026-04-30");
    const a = em(rows, "2026-04-30");
    expect(a.valor).toBe(0);
    expect(a.ganhoDiario).toBe(-2665);
    expect(a.ganhoAcumulado).toBe(0);
  });

  it("aplicação e resgate não contam como ganho", () => {
    const rows = calcularValorCadastradoDiario({
      dataInicio: "2026-02-23",
      dataCalculo: "2026-02-27",
      calendario: calendario("2026-02-23", "2026-02-27"),
      valores: [{ data: "2026-02-24", valor: 1000 }, { data: "2026-02-26", valor: 1500 }],
      movimentacoes: [{ data: "2026-02-24", tipo: "Compra", valor: 1000 }],
    });
    // Entrou 1.000 e passou a valer 1.000: ganho zero.
    expect(em(rows, "2026-02-24").ganhoDiario).toBe(0);
    expect(em(rows, "2026-02-24").valorInvestido).toBe(1000);
    // Subiu para 1.500 sem entrada nova: ganho de 500, 50% sobre a base.
    expect(em(rows, "2026-02-26").ganhoDiario).toBe(500);
    expect(em(rows, "2026-02-26").rentDiariaPct).toBeCloseTo(0.5, 10);
  });

  it("entrega ao motor de carteira o valor como líquido", () => {
    const linhas = valorCadastradoRowsToDailyRows(rodar("2026-03-31"));
    const f = linhas.find((r) => r.data === "2026-02-28")!;
    const m = linhas.find((r) => r.data === "2026-03-31")!;
    expect(f.liquido).toBe(520);
    expect(m.liquido).toBe(2665);
    expect(m.ganhoDiario).toBe(2145);
  });
});
