/**
 * Agrupa na carteira as posições que são o mesmo investimento em fundos diferentes (Daniel,
 * 02/10/2026: "me incomodou um pouco o fato de termos dois lançamentos para o mesmo fundo após a
 * mudança do CNPJ").
 *
 * O dado continua em duas posições, que é o modelo decidido em 13/09/2026 e o único que funciona
 * quando o destino já existia, quando a cota muda na troca ou quando há fusão. O que muda é a
 * leitura: a posição ANTECESSORA sai da lista solta e passa a aparecer dentro da sucessora, que é
 * a que o cliente procura pelo nome atual.
 *
 * A cadeia pode ter mais de um elo (A → B → C): tudo pendura em C, da mais recente para a mais
 * antiga. Elo cuja outra ponta não está na lista (outro portfólio, posição fora da janela) fica
 * onde está - agrupar pela metade esconderia linha.
 */

/** Uma migração: a posição de origem, a de destino e a data do evento. */
export interface ParDeMigracao {
  antecessor: string;
  sucessor: string;
  data: string;
}

export interface ComFilhas<T> {
  linha: T;
  /** Posições anteriores da mesma cadeia, da mais recente para a mais antiga. */
  filhas: T[];
}

/**
 * @param linhas as linhas da carteira, na ordem em que devem aparecer.
 * @param chaveDe como ler a chave (o código de custódia) de cada linha.
 */
export function agruparPorMigracao<T>(
  linhas: T[],
  pares: ParDeMigracao[],
  chaveDe: (linha: T) => string,
): ComFilhas<T>[] {
  const porChave = new Map(linhas.map((l) => [chaveDe(l), l]));

  // Só vale o par cujas duas pontas estão na lista.
  const validos = pares.filter((p) => porChave.has(p.antecessor) && porChave.has(p.sucessor));
  const sucessorDe = new Map<string, string>();
  for (const p of validos) sucessorDe.set(p.antecessor, p.sucessor);
  const dataDe = new Map(validos.map((p) => [p.antecessor, p.data]));

  /**
   * O fim da cadeia a partir de uma chave, ou `null` se ela entra num ciclo - dado torto não pode
   * fazer linha sumir da carteira, e sem esta guarda A→B→A engolia as duas.
   */
  const fimDaCadeia = (chave: string): string | null => {
    const vistos = new Set([chave]);
    let atual = chave;
    while (sucessorDe.has(atual)) {
      const proximo = sucessorDe.get(atual)!;
      if (vistos.has(proximo)) return null;
      vistos.add(proximo);
      atual = proximo;
    }
    return atual;
  };

  const filhasDe = new Map<string, { chave: string; data: string }[]>();
  const agrupadas = new Set<string>();
  for (const [antecessor] of sucessorDe) {
    const fim = fimDaCadeia(antecessor);
    if (!fim || fim === antecessor) continue;
    const lista = filhasDe.get(fim) ?? [];
    lista.push({ chave: antecessor, data: dataDe.get(antecessor)! });
    filhasDe.set(fim, lista);
    agrupadas.add(antecessor);
  }

  return linhas
    // Só sai da lista quem virou filha de alguém.
    .filter((l) => !agrupadas.has(chaveDe(l)))
    .map((l) => ({
      linha: l,
      filhas: (filhasDe.get(chaveDe(l)) ?? [])
        // Da migração mais recente para a mais antiga.
        .sort((a, b) => b.data.localeCompare(a.data))
        .map((f) => porChave.get(f.chave)!)
        .filter(Boolean),
    }));
}
