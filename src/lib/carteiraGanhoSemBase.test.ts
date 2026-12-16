/**
 * Ganho sobre base zero no motor de carteira.
 *
 * A armadilha, vista na tela em 15/12/2026: um dia com ganho e base zero não entra na
 * composição percentual - não há percentual sobre nada - mas a PERDA posterior entra, porque
 * aí a base existe. A categoria Outros Ativos, com a trava de opções que a XP marcou em
 * R$ 2.665,00 do nada e zerou em seguida, fechava com ganho de R$ 0,00 e -100,00%.
 */
import { describe, it, expect } from "vitest";
import { calcularCarteiraRendaFixa } from "./carteiraRendaFixaEngine";
import { valorCadastradoRowsToDailyRows, calcularValorCadastradoDiario } from "./valorCadastradoEngine";

const calendario = ["2026-02-27", "2026-02-28", "2026-03-31", "2026-04-30"]
  .map((data) => ({ data, dia_util: true }));

/** A posição que apareceu valendo 2.665 sem ter custado nada, e depois sumiu. */
const semBase = () =>
  valorCadastradoRowsToDailyRows(calcularValorCadastradoDiario({
    dataInicio: "2026-02-27",
    dataCalculo: "2026-04-30",
    calendario,
    valores: [
      { data: "2026-02-28", valor: 520 },
      { data: "2026-03-31", valor: 2665 },
      { data: "2026-04-30", valor: 0 },
    ],
  }));

/** Uma posição normal: custou 1.000 e subiu para 1.200. */
const comBase = () =>
  valorCadastradoRowsToDailyRows(calcularValorCadastradoDiario({
    dataInicio: "2026-02-27",
    dataCalculo: "2026-04-30",
    calendario,
    valores: [
      { data: "2026-02-27", valor: 1000 },
      { data: "2026-03-31", valor: 1200 },
    ],
    movimentacoes: [{ data: "2026-02-27", tipo: "Compra", valor: 1000 }],
  }));

describe("carteira: ganho sobre base zero", () => {
  it("marca a série como indefinida em vez de fechar em -100%", () => {
    const rows = calcularCarteiraRendaFixa({
      productRows: [semBase()], calendario,
      dataInicio: "2026-02-27", dataCalculo: "2026-04-30",
    });
    const fim = rows[rows.length - 1];
    expect(fim.rentAcumuladaRS).toBeCloseTo(0, 6);
    expect(fim.rentIndefinida).toBe(true);
    // O número que a tela mostrava antes da marca.
    expect(fim.rentAcumuladaPct).toBeCloseTo(-1, 6);
    // A marca vale para a série inteira, não só para o dia que a acendeu.
    expect(rows.every((r) => r.rentIndefinida)).toBe(true);
  });

  it("não acende numa carteira cujo ganho sempre teve base", () => {
    const rows = calcularCarteiraRendaFixa({
      productRows: [comBase()], calendario,
      dataInicio: "2026-02-27", dataCalculo: "2026-04-30",
    });
    const fim = rows[rows.length - 1];
    expect(rows.some((r) => r.rentIndefinida)).toBe(false);
    expect(fim.rentAcumuladaRS).toBeCloseTo(200, 6);
    expect(fim.rentAcumuladaPct).toBeCloseTo(0.2, 6);
  });

  it("a posição sem base não contamina o percentual de quem está junto dela", () => {
    // Na carteira inteira o ganho de 520 TEM base - o patrimônio dos outros produtos - então
    // a soma continua com percentual. A marca é do grupo isolado, não do consolidado.
    const rows = calcularCarteiraRendaFixa({
      productRows: [semBase(), comBase()], calendario,
      dataInicio: "2026-02-27", dataCalculo: "2026-04-30",
    });
    expect(rows.some((r) => r.rentIndefinida)).toBe(false);
    expect(rows[rows.length - 1].rentAcumuladaRS).toBeCloseTo(200, 6);
  });
});
