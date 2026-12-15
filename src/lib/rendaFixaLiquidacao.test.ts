import { describe, it, expect } from "vitest";
import { calcularRendaFixaDiario } from "./rendaFixaEngine";

/**
 * Emissor que entra em regime especial para de pagar juros na data do decreto, mas o papel
 * continua na carteira ate alguem liquidar - o FGC, a massa, um acordo. O motor nao tinha
 * como dizer isso: ou o titulo seguia acruando ate o resgate, ou a serie era cortada.
 *
 * O caso real: CDB BANCO MASTER - JAN/2031, 50 unidades a R$ 1.000 em 06/01/2025, prefixado
 * a 17,20% a.a., vencimento 06/01/2031. O Banco Central liquidou o banco em novembro de 2025
 * e o FGC pagou R$ 55.944,64 em 05/02/2026 (TED no extrato).
 *
 * A XP congelou o PU em 1.147,89. Isso e exatamente 219 dias uteis a 17,20% desde a
 * aplicacao, ou seja 17/11/2025. Sem `rendeAte` o motor seguia ate fevereiro e punha a
 * posicao de 31/01/2026 cerca de R$ 1.800 acima da XP - o maior buraco do batimento mensal
 * de 2026.
 */

const FERIADOS = new Set([
  "2025-01-01","2025-03-03","2025-03-04","2025-04-18","2025-04-21","2025-05-01","2025-06-19",
  "2025-11-20","2025-12-25","2026-01-01","2026-02-16","2026-02-17",
]);

function calendario(de: string, ate: string) {
  const out: { data: string; dia_util: boolean }[] = [];
  const d = new Date(de + "T12:00:00Z");
  const fim = new Date(ate + "T12:00:00Z");
  while (d <= fim) {
    const s = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay();
    out.push({ data: s, dia_util: dow !== 0 && dow !== 6 && !FERIADOS.has(s) });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const LIQUIDACAO = "2025-11-17";

function master(ate: string, rendeAte: string | null) {
  const rows = calcularRendaFixaDiario({
    dataInicio: "2025-01-06",
    dataCalculo: ate,
    taxa: 17.2,
    modalidade: "Prefixado",
    puInicial: 1000,
    calendario: calendario("2025-01-01", ate),
    movimentacoes: [{ data: "2025-01-06", tipo_movimentacao: "Aplicação", valor: 50000 }],
    pagamento: "No Vencimento",
    vencimento: "2031-01-06",
    produtoNome: "CDB",
    rendeAte,
  } as never);
  return rows[rows.length - 1].precoUnitario;
}

describe("emissor em liquidacao", () => {
  it("congela o PU na data do decreto, como a XP", () => {
    // A XP exibia 1.147,89 em 30/01/2026, dois meses e meio depois da liquidacao.
    expect(master("2026-01-30", LIQUIDACAO)).toBeCloseTo(1147.89, 2);
    expect(master("2026-01-30", LIQUIDACAO) * 50).toBeCloseTo(57394.65, 1);
  });

  it("congela mesmo, e nao so atrasa: janeiro e novembro valem o mesmo", () => {
    expect(master("2026-01-30", LIQUIDACAO)).toBeCloseTo(master(LIQUIDACAO, LIQUIDACAO), 6);
  });

  it("sem rendeAte o papel segue acruando, como antes", () => {
    const seguindo = master("2026-01-30", null);
    expect(seguindo).toBeGreaterThan(1183);          // ~R$ 1.800 acima, em 50 unidades
    expect(seguindo * 50 - 57394.65).toBeGreaterThan(1700);
  });
});
