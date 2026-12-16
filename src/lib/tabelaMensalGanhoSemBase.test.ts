import { describe, expect, it } from "vitest";
import { buildDetailRowsFromEngine } from "./detailRowsBuilder";

/**
 * A trava de opcoes de balcao de 2026, reduzida ao essencial: a posicao nasce valendo zero,
 * ganha R$ 520,00 sem que um centavo tenha sido aplicado, sobe para R$ 2.665,00 e devolve
 * tudo. Ganhou e perdeu exatamente o mesmo dinheiro, e o ano fechou em R$ 0,00.
 *
 * A tabela mensal fechava esse ano em -100,00%: o ganho de fevereiro nao tinha denominador e
 * virava 0%, enquanto a perda de abril entrava inteira sobre base cheia. O numero descrevia
 * so a segunda metade da historia.
 */
const dia = (data: string, liquido: number, ganhoDiario: number, rentabilidadeDiaria: number) => ({
  data,
  diaUtil: true,
  liquido,
  aplicacoes: 0,
  resgates: 0,
  saldoCotas: liquido > 0 ? 1 : 0,
  ganhoAcumulado: 0,
  ganhoDiario,
  rentabilidadeDiaria,
});

// 23/02 nasce em zero; 27/02 ainda zero; 02/03 o valor aparece (base zero: indefinido);
// 31/03 sobe de 520 para 2.665 (+412,5%, medido); 30/04 zera (-100%, medido).
const SERIE = [
  dia("2026-02-23", 0, 0, 0),
  dia("2026-02-27", 0, 0, 0),
  dia("2026-03-02", 520, 520, 0),
  dia("2026-03-31", 2665, 2145, 2145 / 520),
  dia("2026-04-30", 0, -2665, -1),
];

describe("tabela mensal: ganho sobre base zero", () => {
  it("nao fecha o ano em -100% quando o ganho e a perda sao o mesmo dinheiro", () => {
    const [ano] = buildDetailRowsFromEngine(SERIE, [], "2026-02-23");

    expect(ano.ganhoNoAno).toBe(0);
    expect(ano.rentNoAno).toBeNull();
    expect(ano.rentAcumulado).toBeNull();
  });

  it("apaga o percentual so do mes que ficou sem base", () => {
    const [ano] = buildDetailRowsFromEngine(SERIE, [], "2026-02-23");

    expect(ano.rentabilidadeMonths[2]).toBeNull();        // marco engloba o ganho sem base
    expect(ano.rentabilidadeMonths[3]).toBeCloseTo(-100, 2); // abril tem base: -100% e real
    expect(ano.percentualCdiMonths?.[2]).toBeNull();
  });

  it("mantem o dinheiro de cada mes, que nunca esteve em duvida", () => {
    const [ano] = buildDetailRowsFromEngine(SERIE, [], "2026-02-23");

    expect(ano.ganhoFinanceiroMonths[2]).toBe(2665);  // 520 + 2.145 no mes de marco
    expect(ano.ganhoFinanceiroMonths[3]).toBe(-2665);
    expect(ano.patrimonioMonths[3]).toBe(0);
  });

  it("deixa em paz a serie que sempre teve base", () => {
    const normal = [
      dia("2026-01-05", 1000, 0, 0),
      dia("2026-01-30", 1010, 10, 0.01),
      dia("2026-02-27", 1020, 10, 10 / 1010),
    ];
    const [ano] = buildDetailRowsFromEngine(normal, [], "2026-01-05");

    expect(ano.rentabilidadeMonths[0]).toBeCloseTo(1, 2);
    expect(ano.rentNoAno).not.toBeNull();
    expect(ano.rentAcumulado).not.toBeNull();
  });
});
