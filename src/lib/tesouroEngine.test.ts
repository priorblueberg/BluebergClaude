import { describe, it, expect } from "vitest";
import { calcularTesouroDiario, tesouroRowsToDailyRows } from "./tesouroEngine";
import { calcularCarteiraRendaFixa } from "./carteiraRendaFixaEngine";

/**
 * Série real do Tesouro IPCA+ 2032 (NTN-B Principal 15/08/2032), PU de venda publicado pelo
 * Tesouro Transparente. É o papel que o Daniel comprou no primário em 09/11/2026.
 */
const DIAS = ["2026-11-06", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12"];
const PU_VENDA = [3083.52, 3102.76, 3110.51, 3116.61, 3119.09];

function cenario() {
  return {
    dataInicio: DIAS[0],
    dataCalculo: DIAS[4],
    calendario: DIAS.map((d) => ({ data: d, dia_util: true })),
    precos: PU_VENDA.map((pu, i) => ({ data: DIAS[i], pu })),
  };
}

describe("tesouroEngine", () => {
  it("compra converte reais em títulos pelo PU do dia", () => {
    const rows = calcularTesouroDiario({
      ...cenario(),
      movimentacoes: [{ data: "2026-11-09", tipo: "Compra", valor: 55965.48 }],
    });
    const compra = rows.find((r) => r.data === "2026-11-09")!;
    const ult = rows[rows.length - 1];

    // 55.965,48 / 3.102,76
    expect(compra.saldoTitulos).toBeCloseTo(55965.48 / 3102.76, 8);
    expect(compra.saldoBruto).toBeCloseTo(55965.48, 2);
    // No dia da compra não há ganho: entrou pelo preço do próprio dia.
    expect(compra.ganhoAcumulado).toBeCloseTo(0, 2);

    expect(ult.saldoTitulos).toBeCloseTo(compra.saldoTitulos, 8);
    expect(ult.saldoBruto).toBeCloseTo((55965.48 / 3102.76) * 3119.09, 2);
    expect(ult.valorInvestido).toBeCloseTo(55965.48, 2);
  });

  it("quantidade informada manda sobre a derivada do PU", () => {
    const rows = calcularTesouroDiario({
      ...cenario(),
      movimentacoes: [{ data: "2026-11-09", tipo: "Compra", valor: 55965.48, quantidade: 18 }],
    });
    const ult = rows[rows.length - 1];

    expect(ult.saldoTitulos).toBeCloseTo(18, 8);
    expect(ult.saldoBruto).toBeCloseTo(18 * 3119.09, 2);
  });

  it("a rentabilidade é a variação do PU, sem juros à parte", () => {
    const rows = calcularTesouroDiario({
      ...cenario(),
      movimentacoes: [{ data: "2026-11-06", tipo: "Compra", valor: 100000 }],
    });
    const ult = rows[rows.length - 1];

    // NTN-B Principal não paga cupom: todo o retorno está no preço.
    expect(ult.rentabilidadeAcumuladaPct).toBeCloseTo(3119.09 / 3083.52 - 1, 8);
    expect(ult.ganhoAcumulado).toBeCloseTo(100000 * (3119.09 / 3083.52 - 1), 2);
  });

  it("venda total zera a posição e realiza o ganho", () => {
    const rows = calcularTesouroDiario({
      ...cenario(),
      movimentacoes: [
        { data: "2026-11-06", tipo: "Compra", valor: 100000 },
        { data: "2026-11-11", tipo: "Resgate Total", valor: 100000 * (3116.61 / 3083.52) },
      ],
    });
    const ult = rows[rows.length - 1];

    expect(ult.saldoTitulos).toBeCloseTo(0, 6);
    expect(ult.saldoBruto).toBeCloseTo(0, 2);
    // O ganho realizado não se perde quando a posição zera.
    expect(ult.ganhoAcumulado).toBeCloseTo(100000 * (3116.61 / 3083.52 - 1), 2);
  });

  it("PU que falta num dia útil repete o anterior e marca o dia como estimado", () => {
    const base = cenario();
    const rows = calcularTesouroDiario({
      ...base,
      precos: base.precos.filter((p) => p.data !== "2026-11-10"),
      movimentacoes: [{ data: "2026-11-06", tipo: "Compra", valor: 100000 }],
    });
    const faltante = rows.find((r) => r.data === "2026-11-10")!;

    expect(faltante.pu).toBeCloseTo(3102.76, 6); // o PU de 09/11
    expect(faltante.puEstimado).toBe(true);
    expect(rows.find((r) => r.data === "2026-11-11")!.puEstimado).toBe(false);
  });

  it("entrega linhas que o motor de carteira consolida", () => {
    const rows = calcularTesouroDiario({
      ...cenario(),
      movimentacoes: [{ data: "2026-11-09", tipo: "Compra", valor: 55965.48 }],
    });
    const carteira = calcularCarteiraRendaFixa({
      dataInicio: DIAS[0],
      dataCalculo: DIAS[4],
      calendario: DIAS.map((d) => ({ data: d, dia_util: true })),
      productRows: [tesouroRowsToDailyRows(rows)],
    });
    const ult = carteira[carteira.length - 1];

    // `liquido` e o patrimonio consolidado da carteira.
    expect(ult.liquido).toBeCloseTo((55965.48 / 3102.76) * 3119.09, 2);
    expect(ult.rentAcumuladaRS).toBeCloseTo((55965.48 / 3102.76) * 3119.09 - 55965.48, 2);
  });
});
