import { describe, expect, it } from "vitest";
import { agruparPorMigracao, type ParDeMigracao } from "./agruparMigracoes";

const l = (chave: string) => ({ chave, nome: `fundo ${chave}` });
const chaveDe = (x: { chave: string }) => x.chave;

describe("agruparPorMigracao", () => {
  it("a antecessora sai da lista e vira filha da sucessora", () => {
    const r = agruparPorMigracao(
      [l("658"), l("659"), l("653")],
      [{ antecessor: "658", sucessor: "659", data: "2025-04-11" }],
      chaveDe,
    );
    expect(r.map((x) => x.linha.chave)).toEqual(["659", "653"]);
    expect(r[0].filhas.map((f) => f.chave)).toEqual(["658"]);
    expect(r[1].filhas).toEqual([]);
  });

  it("cadeia de três elos pendura tudo no último, do mais recente para o mais antigo", () => {
    const r = agruparPorMigracao(
      [l("A"), l("B"), l("C")],
      [
        { antecessor: "A", sucessor: "B", data: "2024-01-10" },
        { antecessor: "B", sucessor: "C", data: "2025-06-20" },
      ],
      chaveDe,
    );
    expect(r.map((x) => x.linha.chave)).toEqual(["C"]);
    expect(r[0].filhas.map((f) => f.chave)).toEqual(["B", "A"]);
  });

  it("par com uma ponta fora da lista não agrupa: linha nenhuma pode sumir", () => {
    const r = agruparPorMigracao(
      [l("658")],
      [{ antecessor: "658", sucessor: "659", data: "2025-04-11" }],
      chaveDe,
    );
    expect(r.map((x) => x.linha.chave)).toEqual(["658"]);
    expect(r[0].filhas).toEqual([]);
  });

  it("duas antecessoras no mesmo destino (fusão) viram duas filhas", () => {
    const r = agruparPorMigracao(
      [l("X"), l("Y"), l("Z")],
      [
        { antecessor: "X", sucessor: "Z", data: "2025-03-01" },
        { antecessor: "Y", sucessor: "Z", data: "2025-05-01" },
      ],
      chaveDe,
    );
    expect(r.map((x) => x.linha.chave)).toEqual(["Z"]);
    expect(r[0].filhas.map((f) => f.chave)).toEqual(["Y", "X"]);
  });

  it("sem migração nenhuma, a lista fica como estava", () => {
    const r = agruparPorMigracao([l("1"), l("2")], [], chaveDe);
    expect(r.map((x) => x.linha.chave)).toEqual(["1", "2"]);
    expect(r.every((x) => x.filhas.length === 0)).toBe(true);
  });

  it("ciclo não trava nem engole a linha", () => {
    const pares: ParDeMigracao[] = [
      { antecessor: "A", sucessor: "B", data: "2025-01-01" },
      { antecessor: "B", sucessor: "A", data: "2025-02-01" },
    ];
    const r = agruparPorMigracao([l("A"), l("B")], pares, chaveDe);
    expect(r.length).toBeGreaterThan(0);
  });
});
