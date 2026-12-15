/**
 * A LIG paga o cupom no dia útil SEGUINTE, não no anterior.
 *
 * Medido em 15/12/2026 na LIG Bradesco ABR/2027 do Daniel - cupom mensal no dia 15, prefixada em
 * 12,72% a.a., 50 papéis de PU 1.000 - contra o Histórico de Carteira da XP em 30/11/2026.
 *
 * 15/11/2026 caiu num domingo e 20/11 é feriado (Consciência Negra), então:
 *
 *   cupom em 16/11 (seguinte)  ->  9 DU até 30/11  ->  50.000 x 1,1272^(9/252)  = 50.214,31
 *   cupom em 13/11 (anterior)  -> 10 DU            ->  50.000 x 1,1272^(10/252) = 50.238,18
 *
 * A XP exibe R$ 50.214,31. O motor exibia 50.238,14.
 *
 * O erro valia ~R$ 24 e aparecia no fechamento de todo mês em que o dia 15 cai em fim de semana.
 * No batimento 2026 contra a XP ele explica os resíduos de fevereiro (+23,37), março (+25,80),
 * agosto (+23,64) e novembro (+23,83) - e some nos seis meses em que o dia 15 é dia útil, onde o
 * resíduo fica entre -2,65 e +1,81.
 */
import { calcularRendaFixaDiario, ajusteDeCupomDoProduto, gerarDatasPagamentoJuros } from "./rendaFixaEngine";

const FERIADOS = new Set([
  "2025-01-01", "2025-03-03", "2025-03-04", "2025-04-18", "2025-04-21", "2025-05-01",
  "2025-06-19", "2025-09-07", "2025-10-12", "2025-11-02", "2025-11-15", "2025-11-20", "2025-12-25",
  "2026-01-01", "2026-02-16", "2026-02-17", "2026-04-03", "2026-04-21", "2026-05-01",
  "2026-06-04", "2026-09-07", "2026-10-12", "2026-11-02", "2026-11-15", "2026-11-20", "2026-12-25",
]);

function calendario(de: string, ate: string) {
  const linhas: { data: string; dia_util: boolean }[] = [];
  const d = new Date(de + "T00:00:00Z");
  const fim = new Date(ate + "T00:00:00Z");
  while (d <= fim) {
    const iso = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay();
    linhas.push({ data: iso, dia_util: dow >= 1 && dow <= 5 && !FERIADOS.has(iso) });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return linhas;
}

const CAL = calendario("2025-01-01", "2026-11-30");

function motor(ajusteViaProduto: string | null) {
  return calcularRendaFixaDiario({
    dataInicio: "2025-01-29",
    dataCalculo: "2026-11-30",
    taxa: 12.72,
    modalidade: "Prefixado",
    puInicial: 1000,
    produtoNome: ajusteViaProduto,
    calendario: CAL,
    movimentacoes: [{ data: "2025-01-29", tipo_movimentacao: "Aplicação Inicial", valor: 50000 }],
    pagamento: "Mensal",
    vencimento: "2027-04-15",
    indexador: null,
  });
}

const saldoEm = (rows: ReturnType<typeof motor>, data: string) => {
  const linha = rows.find((r) => r.data === data);
  if (!linha) throw new Error("sem linha em " + data);
  return Math.round(linha.liquido * 100) / 100;
};

describe("LIG: o cupom anda para a frente", () => {
  it("o produto LIG pede o ajuste 'seguinte'", () => {
    expect(ajusteDeCupomDoProduto("LIG")).toBe("seguinte");
  });

  it("em novembro/2026 o cupom cai em 16/11, não em 13/11", () => {
    const seguinte = gerarDatasPagamentoJuros(
      "2025-01-29", "2027-04-15", "Mensal", CAL, "2026-11-30", "seguinte");
    expect(seguinte.has("2026-11-16")).toBe(true);
    expect(seguinte.has("2026-11-13")).toBe(false);

    const anterior = gerarDatasPagamentoJuros(
      "2025-01-29", "2027-04-15", "Mensal", CAL, "2026-11-30", "anterior");
    expect(anterior.has("2026-11-13")).toBe(true);
  });

  it("a posição em 30/11/2026 bate com a XP: R$ 50.214,31", () => {
    expect(saldoEm(motor("LIG"), "2026-11-30")).toBeCloseTo(50214.31, 1);
  });

  it("com a regra antiga sobrariam R$ 24 - o resíduo que aparecia no batimento", () => {
    const antigo = saldoEm(motor("LCI"), "2026-11-30");
    expect(antigo).toBeCloseTo(50238.18, 1);
    expect(antigo - 50214.31).toBeGreaterThan(20);
  });
});
