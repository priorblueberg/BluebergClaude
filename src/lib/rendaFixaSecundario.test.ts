import { describe, it, expect } from "vitest";
import { calcularRendaFixaDiario } from "./rendaFixaEngine";

/**
 * Papel de renda fixa comprado no SECUNDARIO tem duas taxas, e ate 15/12/2026 o motor so
 * sabia de uma:
 *
 *   - a taxa de EMISSAO governa o cupom que o emissor paga (sai sobre o PAR do titulo);
 *   - a taxa do NEGOCIO - o yield que o comprador travou - governa quanto a posicao VALE.
 *
 * Quando o papel e comprado ao par as duas coincidem e o defeito fica invisivel. Foi assim
 * que ele passou por 32 fechamentos validados contra o Gorila.
 *
 * O caso real: CRA MINERVA - MAR/2029, nota XP 59629243 de 24/05/2024, 50 unidades a
 * 998,154267 (preco sujo), emissao 21/03/2024, par 1.000, cupom semestral a 11,8085% e taxa
 * do negocio de 12,45%. Em 15/12/2026 a XP mostrava R$ 50.815,05 na curva e o motor dava
 * R$ 51.297,24.
 *
 * Tres coisas tiveram de andar juntas, e tirar qualquer uma quebra o numero:
 *   1. o valor acumula pela taxa do NEGOCIO (saldo, PU e o PU entre cupons);
 *   2. o cupom sai sobre o PAR pela taxa de EMISSAO, e nao de "acumulado menos principal",
 *      que num papel de secundario anda por outra taxa;
 *   3. o PRIMEIRO cupom e cheio desde a EMISSAO, nao pro-rata desde a compra: quem detem na
 *      data recebe o periodo inteiro, e o preco sujo pago ja embute os juros corridos.
 */

const FERIADOS = new Set([
  "2024-01-01","2024-02-12","2024-02-13","2024-03-29","2024-05-01","2024-05-30","2024-11-15",
  "2024-11-20","2024-12-25","2025-01-01","2025-03-03","2025-03-04","2025-04-18","2025-04-21",
  "2025-05-01","2025-06-19","2025-11-20","2025-12-25","2026-01-01","2026-02-16","2026-02-17",
  "2026-04-03","2026-04-21","2026-05-01","2026-06-04","2026-09-07","2026-10-12","2026-11-02",
  "2026-11-20","2026-12-25",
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

const MINERVA = {
  dataInicio: "2024-05-24",
  dataCalculo: "2026-12-15",
  taxa: 11.8085,
  modalidade: "Prefixado",
  puInicial: 998.154267,
  calendario: calendario("2024-03-01", "2026-12-15"),
  movimentacoes: [{ data: "2024-05-24", tipo_movimentacao: "Aplicação", valor: 49907.71 }],
  pagamento: "Semestral",
  vencimento: "2029-03-15",
  produtoNome: "CRA",
};

const QUANTIDADE = 50;

function ultimo(extra: Record<string, unknown>) {
  const rows = calcularRendaFixaDiario({ ...MINERVA, ...extra } as never);
  return {
    pu: rows[rows.length - 1].precoUnitario,
    cupons: rows.filter((r) => r.jurosPago > 0.01).map((r) => ({ data: r.data, valor: r.jurosPago })),
  };
}

describe("renda fixa comprada no secundario", () => {
  it("reproduz o CRA Minerva da XP ao centavo em 15/12/2026", () => {
    const { pu, cupons } = ultimo({
      taxaAquisicao: 12.45,
      puPar: 1000,
      dataEmissao: "2024-03-21",
    });

    // A XP, na curva: R$ 50.815,05.
    expect(pu * QUANTIDADE).toBeCloseTo(50815.05, 2);

    // Os cupons tambem: a XP pagou 2.846,35 em 16/03/2026 e 2.869,76 em 15/09/2026. O centavo
    // de folga e arredondamento dela, nao nosso.
    const por = new Map(cupons.map((c) => [c.data, c.valor]));
    expect(por.get("2026-03-16")).toBeCloseTo(2846.35, 1);
    expect(por.get("2026-09-15")).toBeCloseTo(2869.76, 1);
    expect(cupons).toHaveLength(5);
  });

  it("nao mexe em nada quando o papel foi comprado ao par", () => {
    // Sem taxaAquisicao o motor segue pelo caminho antigo, que e o validado contra o Gorila.
    // Este numero e o que ele dava antes da mudanca de 15/12/2026.
    expect(ultimo({}).pu).toBeCloseTo(1025.944842, 6);

    // Taxa de aquisicao IGUAL a de emissao tambem nao e secundario: nada pode mudar.
    expect(ultimo({ taxaAquisicao: 11.8085, puPar: 1000, dataEmissao: "2024-03-21" }).pu)
      .toBeCloseTo(1025.944842, 6);
  });

  it("precisa das tres pecas: tirar qualquer uma erra o saldo", () => {
    const alvo = 50815.05;
    // So a taxa do negocio, sem o par nem a emissao: o cupom sai sobre o preco pago e o
    // primeiro vem pro-rata.
    expect(Math.abs(ultimo({ taxaAquisicao: 12.45 }).pu * QUANTIDADE - alvo)).toBeGreaterThan(100);
    // Com o par, mas sem a emissao: o primeiro cupom ainda e pro-rata desde a compra.
    expect(Math.abs(ultimo({ taxaAquisicao: 12.45, puPar: 1000 }).pu * QUANTIDADE - alvo))
      .toBeGreaterThan(100);
  });
});
