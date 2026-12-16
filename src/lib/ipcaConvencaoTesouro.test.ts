import { describe, it, expect } from "vitest";
import { construirFatoresIpcaDiarios } from "./ipcaEngine";
import { convencaoIpcaDoProduto } from "./ipcaSeries";

/**
 * A convencao do VNA da NTN-B, medida contra a tela da XP na curva.
 *
 * As tres NTN-B Principal compradas em 09/11/2026 (vencimentos 15/05/2029, 15/02/2030 e
 * 15/05/2032) divergiam da XP por um fator COMUM, igual nos tres papeis apesar de taxas e
 * prazos diferentes - assinatura de convencao errada, nao de marcacao a mercado. Rodar a
 * mesma carteira na convencao do Tesouro derruba a divergencia de R$ 144,48 para R$ 0,70
 * em 30/11/2026 e de R$ 101,73 para R$ 11 em 16/12/2026. O que sobra e a projecao ANBIMA:
 * nossa captura e quinzenal e perde as revisoes entre uma leitura e outra.
 */

// Calendario real de dias uteis do periodo, do `calendario_dias_uteis`. Conferido dia a
// dia em 16/12/2026: fim de semana mais estes nove feriados reproduz as 212 linhas.
const FERIADOS = new Set([
  "2026-09-07", "2026-10-12", "2026-11-02", "2026-11-20", "2026-12-25",
  "2027-01-01", "2027-02-08", "2027-02-09", "2027-03-26",
]);
const CAL: { data: string; dia_util: boolean }[] = [];
for (let t = Date.UTC(2026, 8, 1); t <= Date.UTC(2027, 2, 31); t += 86400000) {
  const d = new Date(t);
  const iso = d.toISOString().slice(0, 10);
  const dow = d.getUTCDay();
  CAL.push({ data: iso, dia_util: dow !== 0 && dow !== 6 && !FERIADOS.has(iso) });
}

// Series reais do `historico_ipca` e do `historico_ipca_projecao`.
const COMP = [
  { competencia: "2026-07", numero_indice: 7657.73, variacao_mensal: 0.07, data_publicacao: "2026-08-11" },
  { competencia: "2026-08", numero_indice: 7633.23, variacao_mensal: -0.32, data_publicacao: "2026-09-11" },
  { competencia: "2026-09", numero_indice: 7695.82, variacao_mensal: 0.82, data_publicacao: "2026-10-09" },
  { competencia: "2026-10", numero_indice: 7706.59, variacao_mensal: 0.14, data_publicacao: "2026-11-12" },
  { competencia: "2026-11", numero_indice: 7734.33, variacao_mensal: 0.36, data_publicacao: "2026-12-11" },
];
const PROJ = [
  { competencia: "2026-10", variacao_projetada: 0.27, data_referencia: "2026-10-09" },
  { competencia: "2026-10", variacao_projetada: 0.21, data_referencia: "2026-10-26" },
  { competencia: "2026-11", variacao_projetada: 0.38, data_referencia: "2026-11-13" },
  { competencia: "2026-11", variacao_projetada: 0.34, data_referencia: "2026-11-27" },
  { competencia: "2026-12", variacao_projetada: 0.78, data_referencia: "2026-12-14" },
];

function fatores(convencao: "privado" | "tesouro", dataInicio: string | null) {
  return construirFatoresIpcaDiarios({
    diaAniversario: 15, calendario: CAL, competencias: COMP, projecao: PROJ,
    dataInicio, convencao,
  });
}

/** Produto dos fatores diarios em (de, ate]. */
function acumulado(f: Map<string, number>, de: string, ate: string) {
  let a = 1;
  for (const [d, v] of f) if (d > de && d <= ate) a *= v;
  return a;
}

describe("convencao do IPCA: Tesouro x privado", () => {
  it("o ciclo que abre em 15/M corre a competencia M no Tesouro e M-1 no privado", () => {
    // Ciclo 15/10 -> 15/11/2026, fechado com os dois indices ja divulgados.
    // setembro = +0,82% (o que o papel privado corrige), outubro = +0,14% (o VNA).
    const privado = acumulado(fatores("privado", null), "2026-10-15", "2026-11-15");
    const tesouro = acumulado(fatores("tesouro", null), "2026-10-15", "2026-11-15");
    expect(privado).toBeCloseTo(7695.82 / 7633.23, 8); // setembro
    expect(tesouro).toBeCloseTo(7706.59 / 7695.82, 8); // outubro
  });

  it("explica a divergencia das NTN-B contra a XP em 30/11/2026", () => {
    // A XP na curva estava R$ 144,48 acima do nosso numero, sobre uma posicao de
    // ~R$ 162,3 mil: -0,089% de fator. A convencao do Tesouro cobre quase tudo.
    const p = acumulado(fatores("privado", "2026-11-09"), "2026-11-09", "2026-11-30");
    const t = acumulado(fatores("tesouro", "2026-11-09"), "2026-11-09", "2026-11-30");
    const razao = t / p - 1;
    expect(razao).toBeGreaterThan(-0.00095);
    expect(razao).toBeLessThan(-0.00082);
  });

  it("o sinal da divergencia inverte em dezembro, como na tela da XP", () => {
    // Nao e um erro que so cresce: em novembro o nosso numero estava ACIMA da XP e em
    // dezembro passa a ficar abaixo, porque a competencia atrasada troca 0,82% (setembro)
    // por 0,14% (outubro) e depois 0,36% (novembro) por 0,78% (projecao de dezembro).
    const p = fatores("privado", "2026-11-09"), t = fatores("tesouro", "2026-11-09");
    const emNov = acumulado(t, "2026-11-09", "2026-11-30") / acumulado(p, "2026-11-09", "2026-11-30");
    const emDez = acumulado(t, "2026-11-09", "2026-12-16") / acumulado(p, "2026-11-09", "2026-12-16");
    expect(emNov).toBeLessThan(1);
    expect(emDez).toBeGreaterThan(1);
  });

  it("o VNA reprecifica o ciclo desde a abertura, nao desde a compra", () => {
    // O papel foi comprado em 09/11, dentro do ciclo aberto em 15/10, e o IPCA de outubro
    // so saiu em 12/11. No privado o ajuste da divulgacao cobre so os dias a partir da
    // compra; no Tesouro cobre o ciclo inteiro, porque o VNA e do titulo e nao do dono.
    // Sem isso sobrava um degrau fixo no dia da divulgacao.
    const semCompra = acumulado(fatores("tesouro", null), "2026-11-09", "2026-11-30");
    const comCompra = acumulado(fatores("tesouro", "2026-11-09"), "2026-11-09", "2026-11-30");
    expect(comCompra).toBeCloseTo(semCompra, 10);
  });

  it("a convencao privada nao mudou", () => {
    // O default tem que ser bit a bit o que os 157 ciclos medidos contra o Gorila validaram.
    const antes = construirFatoresIpcaDiarios({
      diaAniversario: 15, calendario: CAL, competencias: COMP, projecao: PROJ,
      dataInicio: "2026-11-09",
    });
    const explicito = fatores("privado", "2026-11-09");
    expect(Array.from(antes.entries())).toEqual(Array.from(explicito.entries()));
  });

  it("a convencao vem do produto, nunca do dia do vencimento", () => {
    expect(convencaoIpcaDoProduto("Tesouro Direto")).toBe("tesouro");
    expect(convencaoIpcaDoProduto("Tesouro IPCA+")).toBe("tesouro");
    expect(convencaoIpcaDoProduto("tesouro direto")).toBe("tesouro");
    // A debenture COMGAS tambem vence dia 15 e bate com o Gorila na convencao privada.
    expect(convencaoIpcaDoProduto("Debêntures")).toBe("privado");
    expect(convencaoIpcaDoProduto("LCI")).toBe("privado");
    expect(convencaoIpcaDoProduto("CDB")).toBe("privado");
    expect(convencaoIpcaDoProduto(null)).toBe("privado");
    expect(convencaoIpcaDoProduto(undefined)).toBe("privado");
  });
});
