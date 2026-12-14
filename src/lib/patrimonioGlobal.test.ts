import { describe, expect, it } from "vitest";
import { fimDeMesDaCarteira, montarPatrimonioPorConta, resumoDoPatrimonio, serieDoPatrimonio, type SaldoMensal } from "./patrimonioGlobal";

const s = (ano_mes: string, instituicao: string, tipo_conta: string, saldo_final: number): SaldoMensal =>
  ({ ano_mes, instituicao, tipo_conta, saldo_final });

describe("montarPatrimonioPorConta", () => {
  it("põe cada conta na sua linha e soma o total do mês", () => {
    const r = montarPatrimonioPorConta([
      s("2026-01-01", "Bradesco", "Conta Corrente", 5245.85),
      s("2026-01-01", "XP Investimentos", "Conta Corrente", 12142.07),
    ]);
    const ano = r.anos[0];
    expect(ano.ano).toBe(2026);
    expect(ano.linhas.find((l) => l.chave === "cc")!.valores[0]).toBe(5245.85);
    expect(ano.linhas.find((l) => l.chave === "cc_xp")!.valores[0]).toBe(12142.07);
    expect(ano.total[0]).toBe(17387.92);
  });

  it("mês sem saldo nenhum fica null, e não zero", () => {
    const r = montarPatrimonioPorConta([s("2026-01-01", "Bradesco", "Conta Corrente", 100)]);
    expect(r.anos[0].total[1]).toBeNull();
    expect(r.anos[0].linhas.find((l) => l.chave === "cc")!.valores[1]).toBeNull();
  });

  it("a linha de investimentos vem do portfólio, e não do saldo digitado da XP", () => {
    const r = montarPatrimonioPorConta(
      [
        s("2026-07-01", "Bradesco", "Conta Corrente", 9085.33),
        // o saldo manual da XP e a custódia do Maurício saem por desenho
        s("2026-07-01", "XP Investimentos", "Investimentos", 1572678.49),
        s("2026-07-01", "Conta Maurício", "Investimentos", 280897.54),
        // a Conta Investimento NÃO sai: é caixa da corretora e tem linha própria desde 10/12/2026
        s("2026-07-01", "XP Investimentos", "Conta Investimento", 525.5),
        // a conta internacional também virou portfólio
        s("2026-07-01", "XP Internacional", "Investimentos", 100000),
      ],
      new Map([["2026-07", 125135]]),
    );
    const ano = r.anos[0];
    expect(ano.linhas.find((l) => l.chave === "portfolio")!.valores[6]).toBe(125135);
    expect(ano.linhas.find((l) => l.chave === "cc_inv")!.valores[6]).toBe(525.5);
    // 9.085,33 + 125.135 + 525,50: o caixa da corretora entra, o saldo digitado não
    expect(ano.total[6]).toBe(134745.83);
    expect(r.foraDaTabela).toEqual([]);
  });

  it("a Conta Investimento é caixa, apesar do nome (Daniel, 10/12/2026)", () => {
    const r = montarPatrimonioPorConta([
      s("2026-07-01", "XP Investimentos", "Conta Investimento", 525.5),
    ], new Map([["2026-07", 1000]]));
    const ano = r.anos[0];
    expect(ano.linhas.find((l) => l.chave === "cc_inv")!.modulo).toBe("caixa");
    expect(ano.subtotais.caixa[6]).toBe(525.5);
    expect(ano.subtotais.investimentos[6]).toBe(1000);
  });

  it("fonte declarada: a linha de investimentos vem do saldo digitado, e o portfólio é ignorado", () => {
    const entrada = [
      s("2026-07-01", "Bradesco", "Conta Corrente", 9085.33),
      s("2026-07-01", "XP Investimentos", "Investimentos", 1572678.49),
      s("2026-07-01", "XP Investimentos", "Conta Investimento", 525.5),
    ];
    const r = montarPatrimonioPorConta(entrada, new Map([["2026-07", 125135]]), "declarado");
    const ano = r.anos[0];
    expect(ano.linhas.find((l) => l.chave === "portfolio")!.valores[6]).toBe(1572678.49);
    expect(ano.total[6]).toBe(1582289.32);
    // em uso, o saldo digitado não é mais "conta sem linha"
    expect(r.foraDaTabela).toEqual([]);
  });

  it("fonte declarada só tem os meses declarados: agosto em diante fica em branco", () => {
    const r = montarPatrimonioPorConta([
      s("2026-07-01", "XP Investimentos", "Investimentos", 1000),
      s("2026-08-01", "Bradesco", "Conta Corrente", 50),
    ], new Map([["2026-08", 999999]]), "declarado");
    const linha = r.anos[0].linhas.find((l) => l.chave === "portfolio")!;
    expect(linha.valores[6]).toBe(1000);
    expect(linha.valores[7]).toBeNull();
    expect(r.anos[0].total[7]).toBe(50);
  });

  it("sem o portfólio, a linha de investimentos fica em branco e o resto continua", () => {
    const r = montarPatrimonioPorConta([s("2026-07-01", "Bradesco", "Conta Corrente", 100)], null);
    expect(r.anos[0].linhas.find((l) => l.chave === "portfolio")!.valores[6]).toBeNull();
    expect(r.anos[0].total[6]).toBe(100);
  });

  it("o período é o das contas: mês do portfólio anterior ao primeiro saldo não entra", () => {
    const r = montarPatrimonioPorConta(
      [s("2024-12-01", "Bradesco", "Conta Corrente", 100)],
      new Map([["2023-05", 999], ["2024-12", 50], ["2026-09", 70]]),
    );
    // 2023 não aparece; 2026 aparece porque o portfólio tem setembro, e 2025 fica no meio
    expect(r.anos.map((a) => a.ano)).toEqual([2026, 2025, 2024]);
    expect(r.anos[2].total[11]).toBe(150);
    expect(r.anos[0].total[8]).toBe(70);
  });

  it("conta que não tem linha é devolvida, e não descartada em silêncio", () => {
    const r = montarPatrimonioPorConta([
      s("2026-01-01", "Bradesco", "Conta Corrente", 100),
      s("2026-01-01", "Nubank", "Conta Corrente", 50),
      s("2026-02-01", "Nubank", "Conta Corrente", 60),
    ]);
    expect(r.foraDaTabela).toEqual([{ instituicao: "Nubank", tipoConta: "Conta Corrente", meses: 2 }]);
    // e não entra no total: a tabela só soma o que mostra
    expect(r.anos[0].total[0]).toBe(100);
  });

  it("anos do mais recente para o mais antigo, e saldo negativo preservado", () => {
    const r = montarPatrimonioPorConta([
      s("2025-01-01", "Conta Luciana", "Conta Corrente", -550),
      s("2026-01-01", "Conta Luciana", "Conta Corrente", -5567.3),
    ]);
    expect(r.anos.map((a) => a.ano)).toEqual([2026, 2025]);
    expect(r.anos[1].linhas.find((l) => l.chave === "luciana")!.valores[0]).toBe(-550);
  });

  it("aceita o saldo como texto, que é como o numeric chega pelo PostgREST", () => {
    const r = montarPatrimonioPorConta([
      { ano_mes: "2026-03-01", instituicao: "Bradesco", tipo_conta: "Conta Corrente", saldo_final: "110757.12" },
    ]);
    expect(r.anos[0].total[2]).toBe(110757.12);
  });
});

describe("fimDeMesDaCarteira", () => {
  it("pega o último dia calculado de cada mês", () => {
    const m = fimDeMesDaCarteira([
      { data: "2026-06-29", liquido: 10 },
      { data: "2026-06-30", liquido: 11 },
      { data: "2026-07-01", liquido: 12 },
      { data: "2026-07-21", liquido: 15 },
    ]);
    expect(m.get("2026-06")).toBe(11);
    expect(m.get("2026-07")).toBe(15);
  });

  it("independe da ordem de chegada", () => {
    const m = fimDeMesDaCarteira([
      { data: "2026-06-30", liquido: 11 },
      { data: "2026-06-02", liquido: 9 },
    ]);
    expect(m.get("2026-06")).toBe(11);
  });
});

describe("serieDoPatrimonio", () => {
  it("usa o Total de cada mês, em ordem cronológica, e pula mês sem saldo", () => {
    const p = montarPatrimonioPorConta([
      s("2026-02-01", "Bradesco", "Conta Corrente", 200),
      s("2025-12-01", "Bradesco", "Conta Corrente", 100),
      s("2026-01-01", "Conta Luciana", "Conta Corrente", -50),
    ]);
    expect(serieDoPatrimonio(p)).toEqual([
      { data: "2025-12", label: "dez/25", patrimonio: 100 },
      { data: "2026-01", label: "jan/26", patrimonio: -50 },
      { data: "2026-02", label: "fev/26", patrimonio: 200 },
    ]);
  });
});

describe("resumoDoPatrimonio", () => {
  it("último Total e a variação sobre o mês anterior", () => {
    const r = resumoDoPatrimonio(montarPatrimonioPorConta([
      s("2026-07-01", "Bradesco", "Conta Corrente", 200),
      s("2026-08-01", "Bradesco", "Conta Corrente", 150),
    ]));
    expect(r.atual).toEqual({ data: "2026-08", label: "ago/26", valor: 150 });
    expect(r.anterior).toEqual({ data: "2026-07", label: "jul/26", valor: 200 });
    expect(r.variacaoPct).toBeCloseTo(-25, 10);
  });

  it("sem mês anterior não há variação", () => {
    const r = resumoDoPatrimonio(montarPatrimonioPorConta([s("2026-08-01", "Bradesco", "Conta Corrente", 150)]));
    expect(r.atual?.valor).toBe(150);
    expect(r.variacaoPct).toBeNull();
  });
});

describe("módulos Caixa e Investimentos", () => {
  it("subtotais por módulo somam o total, e a previdência entra em Investimentos", () => {
    const r = montarPatrimonioPorConta(
      [
        s("2026-07-01", "Bradesco", "Conta Corrente", 9085.33),
        s("2026-07-01", "Conta Luciana", "Conta Corrente", -100),
        s("2026-07-01", "Conta Previdência", "Investimentos", 8855.72),
      ],
      new Map([["2026-07", 125135]]),
    );
    const ano = r.anos[0];
    expect(ano.subtotais.caixa[6]).toBe(8985.33);
    expect(ano.subtotais.investimentos[6]).toBe(133990.72);
    expect(ano.total[6]).toBe(142976.05);
    expect(ano.linhas.find((l) => l.chave === "previdencia")!.modulo).toBe("investimentos");
  });

  it("os cards usam o mesmo mês para os dois módulos, mesmo com um deles vazio", () => {
    const r = resumoDoPatrimonio(montarPatrimonioPorConta(
      [s("2026-08-01", "Bradesco", "Conta Corrente", 100)],
      new Map([["2026-08", 50], ["2026-09", 70]]),
    ));
    expect(r.atual?.data).toBe("2026-09");
    expect(r.modulos).toEqual({ caixa: null, investimentos: 70 });
  });
});
