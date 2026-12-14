/**
 * Patrimônio por Conta: a tabela do dashboard de finanças pessoais, trazida para o Blueberg.
 *
 * A referência é `renderPatrimonioPorConta` em `financas-pessoais/_dashboard/index.html`, e esta
 * função reproduz o que ela faz, com uma diferença deliberada: conta que está na base e não tem
 * linha na tabela é DEVOLVIDA, em `foraDaTabela`, em vez de sumir. O dashboard original descarta
 * em silêncio, e foi exatamente assim que a Custódia do Maurício (R$ 288 mil) ficou fora de uma
 * tabela sem ninguém perceber.
 *
 * O dado vem de `saldos_mensais`, do projeto de finanças pessoais, pela edge function
 * `patrimonio-pessoal` - nunca direto do navegador (ver o cabeçalho da função).
 *
 * Uma linha NÃO vem de lá: a de investimentos. Até 21/09/2026 ela era "XP Investimentos", o
 * saldo que o Daniel digitava todo mês em `saldos_mensais`, com a custódia do Maurício descontada.
 * Desde então é o patrimônio do portfólio **Pessoal** no próprio Blueberg, calculado pelos
 * motores - e a custódia do Maurício deixou de ser desconto, porque virou portfólio próprio.
 */

export interface SaldoMensal {
  /** Primeiro dia do mês, `AAAA-MM-01`. */
  ano_mes: string;
  instituicao: string;
  tipo_conta: string;
  saldo_final: number | string;
}

/**
 * Os dois módulos do Blueberg (Daniel, 21/09/2026). Caixa é o dinheiro das contas, que vem do banco
 * de finanças pessoais; Investimentos é o que o Blueberg calcula. O Patrimônio Global é onde os
 * dois se encontram.
 */
export type Modulo = "caixa" | "investimentos";

/**
 * De onde vem a linha de investimentos (seletor da página, Daniel 10/12/2026).
 *
 * - `blueberg`: o portfólio **Pessoal** calculado pelos motores. É o número vivo, mas hoje só tem
 *   os fundos e uma ação - a renda fixa e as moedas do Daniel estão no portfólio de testes, e os
 *   títulos públicos não existem porque falta o motor de Tesouro Direto.
 * - `declarado`: o saldo que o Daniel digitava em `saldos_mensais` (`XP Investimentos` /
 *   `Investimentos`). Cobre a carteira inteira, mas é manual e **parou em jul/2026**.
 *
 * Os dois existem porque nenhum está completo. Quando o Blueberg tiver a carteira toda, o
 * declarado deixa de ser necessário.
 */
export type FonteDeInvestimentos = "blueberg" | "declarado";

/** A chave de `saldos_mensais` que guarda o saldo declarado à mão. */
const DECLARADO = "XP Investimentos|Investimentos";

export interface LinhaDaConta {
  chave: string;
  rotulo: string;
  modulo: Modulo;
  /** Doze posições, janeiro a dezembro. `null` é mês sem saldo registrado. */
  valores: (number | null)[];
}

export interface AnoDoPatrimonio {
  ano: number;
  linhas: LinhaDaConta[];
  /** Soma das linhas de cada módulo no mês; `null` quando nenhuma linha do módulo tem valor. */
  subtotais: Record<Modulo, (number | null)[]>;
  /** Soma das contas com saldo no mês; `null` quando nenhuma tem. */
  total: (number | null)[];
}

export interface PatrimonioPorConta {
  /** Do ano mais recente para o mais antigo. */
  anos: AnoDoPatrimonio[];
  /** Combinações de instituição e tipo de conta que existem na base e não entram em linha nenhuma. */
  foraDaTabela: { instituicao: string; tipoConta: string; meses: number }[];
}

/** A ordem e os rótulos são os do dashboard de referência, linha a linha. */
export const CONTAS_DO_PATRIMONIO: {
  chave: string; rotulo: string; instituicao: string; tipoConta: string; modulo: Modulo;
}[] = [
  // ── Caixa ──
  { chave: "cc", rotulo: "Conta Corrente", instituicao: "Bradesco", tipoConta: "Conta Corrente", modulo: "caixa" },
  { chave: "cc_xp", rotulo: "Conta Digital", instituicao: "XP Investimentos", tipoConta: "Conta Corrente", modulo: "caixa" },
  // Caixa da corretora: o dinheiro que espera aplicacao ou acabou de ser resgatado. E conta de
  // caixa como as duas acima, apesar do nome (Daniel, 10/12/2026). Ficou sem linha de 21/09/2026
  // ate aqui - ver o comentario em FORA_POR_DESENHO.
  { chave: "cc_inv", rotulo: "Conta Investimento", instituicao: "XP Investimentos", tipoConta: "Conta Investimento", modulo: "caixa" },
  // Cartão de benefícios da empresa (Daniel, 24/09/2026). O crédito mensal é salário e o gasto é
  // despesa de verdade, então a conta entra no resultado como qualquer outra do caixa.
  { chave: "caju", rotulo: "Conta Caju", instituicao: "Conta Caju", tipoConta: "Conta Corrente", modulo: "caixa" },
  { chave: "adriana", rotulo: "Conta Adriana", instituicao: "Conta Adriana", tipoConta: "Conta Corrente", modulo: "caixa" },
  { chave: "mauricio", rotulo: "Conta Maurício", instituicao: "Conta Maurício", tipoConta: "Conta Corrente", modulo: "caixa" },
  // Conta Luciana engoliu a Conta Samambaia e a Conta Osvaldo Cruz em 29/09/2026 (Daniel: "essas
  // duas foram com a Luciana tambem"): os tres imoveis e os reembolsos viraram uma conta so, no
  // modelo da Conta Mauricio. Saldo negativo aqui e o Daniel devendo a ela.
  { chave: "luciana", rotulo: "Conta Luciana", instituicao: "Conta Luciana", tipoConta: "Conta Corrente", modulo: "caixa" },
  // ── Investimentos ──
  // Não vem de `saldos_mensais`: é o portfólio Pessoal, passado de fora (ver `investimentos`).
  // "Investimentos" e nao "Portfolio Pessoal" (Daniel, 10/12/2026): a linha troca de fonte pelo
  // seletor da pagina, e o portfolio do Blueberg e so uma das duas.
  { chave: "portfolio", rotulo: "Investimentos", instituicao: "", tipoConta: "", modulo: "investimentos" },
  // Previdência é investimento, mas o Blueberg ainda não tem o produto: continua vindo do saldo
  // digitado, já sob Investimentos (decisão do Daniel, 21/09/2026).
  { chave: "previdencia", rotulo: "Previdência", instituicao: "Conta Previdência", tipoConta: "Investimentos", modulo: "investimentos" },
];

/**
 * Combinações que existem na base e não têm linha POR DESENHO, cada uma com o motivo. Só estas
 * ficam fora de `foraDaTabela`; qualquer outra que aparecer é devolvida para a tela mostrar.
 */
const FORA_POR_DESENHO: Record<string, string> = {
  // O saldo da XP digitado à mão. Substituído em 21/09/2026 pelo portfólio Pessoal do Blueberg.
  "XP Investimentos|Investimentos": "substituída pelo portfólio Pessoal",
  // Os dólares da conta internacional. Também passam a vir do portfólio Pessoal, na carteira de
  // moedas (decisão do Daniel, 21/09/2026): o Blueberg deixa de separar a conta internacional.
  "XP Internacional|Investimentos": "substituída pelo portfólio Pessoal (moedas)",
  // A Conta Investimento ficava aqui, porque estava DENTRO do saldo acima ("ESCOPO: investido +
  // Conta Investimento", na observação de cada mês). Quando aquele saldo digitado foi substituído
  // pelo portfólio Pessoal, em 21/09/2026, a premissa morreu: o portfólio calcula ATIVOS e não tem
  // caixa de corretora. A exclusão ficou e o saldo deixou de ser contado por qualquer linha, em
  // toda a série (R$ 237.892,50 só em dez/2025). Tem linha própria desde 10/12/2026.
  // Dinheiro do Maurício guardado na XP do Daniel. É dele, não patrimônio do Daniel. Antes era
  // descontado do saldo da XP; agora vive no portfólio Maurício do Blueberg e simplesmente não
  // entra aqui.
  "Conta Maurício|Investimentos": "custódia do Maurício, fora do patrimônio do Daniel",
};

const chaveDe = (instituicao: string, tipoConta: string) => `${instituicao}|${tipoConta}`;
const centavos = (n: number) => Math.round(n * 100) / 100;

/**
 * @param investimentos patrimônio do portfólio Pessoal no fim de cada mês, por `AAAA-MM`. `null`
 *   quando não há como calcular (o portfólio em uso não é o Pessoal): a linha fica em branco.
 */
export function montarPatrimonioPorConta(
  saldos: SaldoMensal[],
  investimentos: Map<string, number> | null = null,
  fonte: FonteDeInvestimentos = "blueberg",
): PatrimonioPorConta {
  const linhaPorConta = new Map(
    CONTAS_DO_PATRIMONIO
      .filter((c) => c.instituicao)
      .map((c) => [chaveDe(c.instituicao, c.tipoConta), c.chave]),
  );
  // No modo declarado o saldo digitado DEIXA de ser descartado: ele é a linha de investimentos.
  // Entrar aqui também o tira de `foraDaTabela`, porque passa a estar em uso.
  if (fonte === "declarado") linhaPorConta.set(DECLARADO, "portfolio");

  // chave da linha -> "AAAA-MM" -> saldo
  const valores = new Map<string, Map<string, number>>(
    CONTAS_DO_PATRIMONIO.map((c) => [c.chave, new Map()]),
  );
  const fora = new Map<string, { instituicao: string; tipoConta: string; meses: number }>();
  // O período da tabela é o das CONTAS: começa no primeiro mês com saldo registrado. Antes disso
  // o "Total" seria só o portfólio, e pareceria patrimônio inteiro. Termina no último mês de
  // qualquer das duas fontes, para o mês corrente do portfólio aparecer.
  let primeiroMes: string | null = null;
  let ultimoMes: string | null = null;
  const marcar = (ym: string) => {
    if (!primeiroMes || ym < primeiroMes) primeiroMes = ym;
    if (!ultimoMes || ym > ultimoMes) ultimoMes = ym;
  };

  for (const s of saldos) {
    const ym = String(s.ano_mes).slice(0, 7);
    const valor = Number(s.saldo_final);
    if (!Number.isFinite(valor)) continue;
    const chave = chaveDe(s.instituicao, s.tipo_conta);

    const linha = linhaPorConta.get(chave);
    if (linha) {
      valores.get(linha)!.set(ym, valor);
      marcar(ym);
      continue;
    }
    if (!(chave in FORA_POR_DESENHO)) {
      const atual = fora.get(chave) ?? { instituicao: s.instituicao, tipoConta: s.tipo_conta, meses: 0 };
      atual.meses++;
      fora.set(chave, atual);
    }
  }

  if (fonte === "blueberg" && investimentos && primeiroMes) {
    const linha = valores.get("portfolio")!;
    for (const [ym, valor] of investimentos) {
      if (ym < primeiroMes) continue;
      linha.set(ym, centavos(valor));
      marcar(ym);
    }
  }

  if (!primeiroMes || !ultimoMes) return { anos: [], foraDaTabela: [...fora.values()] };
  const anoIni = Number((primeiroMes as string).slice(0, 4));
  const anoFim = Number((ultimoMes as string).slice(0, 4));

  const resultado: AnoDoPatrimonio[] = Array.from({ length: anoFim - anoIni + 1 }, (_, i) => anoFim - i)
    .map((ano) => {
      const linhas: LinhaDaConta[] = CONTAS_DO_PATRIMONIO.map((c) => ({
        chave: c.chave,
        rotulo: c.rotulo,
        modulo: c.modulo,
        valores: Array.from({ length: 12 }, (_, i) =>
          valores.get(c.chave)!.get(`${ano}-${String(i + 1).padStart(2, "0")}`) ?? null),
      }));
      const somar = (das: LinhaDaConta[]) => Array.from({ length: 12 }, (_, i) => {
        const doMes = das.map((l) => l.valores[i]).filter((v): v is number => v != null);
        return doMes.length ? centavos(doMes.reduce((a, b) => a + b, 0)) : null;
      });
      return {
        ano,
        linhas,
        subtotais: {
          caixa: somar(linhas.filter((l) => l.modulo === "caixa")),
          investimentos: somar(linhas.filter((l) => l.modulo === "investimentos")),
        },
        total: somar(linhas),
      };
    });

  return {
    anos: resultado,
    foraDaTabela: [...fora.values()].sort((a, b) => b.meses - a.meses),
  };
}

/**
 * O patrimônio da carteira no fim de cada mês: o valor do último dia calculado dentro do mês.
 * No mês corrente é o valor mais recente, e o mês ainda está aberto.
 */
export function fimDeMesDaCarteira(linhas: { data: string; liquido: number }[]): Map<string, number> {
  const porMes = new Map<string, { data: string; valor: number }>();
  for (const l of linhas) {
    if (!Number.isFinite(l.liquido)) continue;
    const ym = l.data.slice(0, 7);
    const atual = porMes.get(ym);
    if (!atual || l.data > atual.data) porMes.set(ym, { data: l.data, valor: l.liquido });
  }
  return new Map([...porMes].map(([ym, v]) => [ym, v.valor]));
}

const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/**
 * A série do gráfico: o Total de cada mês, em ordem cronológica, pulando os meses sem nenhum
 * saldo. É o mesmo número da linha Total das tabelas - o gráfico não recalcula nada.
 */
export function serieDoPatrimonio(p: PatrimonioPorConta): { data: string; label: string; patrimonio: number }[] {
  return [...p.anos]
    .sort((a, b) => a.ano - b.ano)
    .flatMap((ano) => ano.total.map((v, i) => ({ ano: ano.ano, mes: i, v })))
    .filter((x): x is { ano: number; mes: number; v: number } => x.v != null)
    .map((x) => ({
      data: `${x.ano}-${String(x.mes + 1).padStart(2, "0")}`,
      label: `${MESES_CURTOS[x.mes]}/${String(x.ano).slice(2)}`,
      patrimonio: x.v,
    }));
}

export interface ResumoDoPatrimonio {
  /** O Total do mês mais recente que tem saldo, e o do mês anterior a ele na série. */
  atual: { data: string; label: string; valor: number } | null;
  /** O subtotal de cada módulo NO MESMO mês do `atual`, para os cards somarem. `null` sem saldo. */
  modulos: Record<Modulo, number | null>;
  anterior: { data: string; label: string; valor: number } | null;
  /** Variação do atual sobre o anterior, em %. `null` sem anterior ou com anterior zero. */
  variacaoPct: number | null;
}

/**
 * Os cards: o último Total e a variação sobre o mês anterior.
 *
 * O último Total é o da tabela, sem carregar saldo de conta para a frente. É a regra 4.0 do
 * instrucoes-projeto ("patrimônio geral só no fim"): no meio do ciclo de importação o número fica
 * incompleto, e isso é esperado - a tela mostra o mês de referência para não enganar.
 */
export function resumoDoPatrimonio(p: PatrimonioPorConta): ResumoDoPatrimonio {
  const serie = serieDoPatrimonio(p);
  const ponto = (x: { data: string; label: string; patrimonio: number } | undefined) =>
    x ? { data: x.data, label: x.label, valor: x.patrimonio } : null;
  const atual = ponto(serie.at(-1));
  const anterior = ponto(serie.at(-2));
  const variacaoPct = atual && anterior && anterior.valor !== 0
    ? (atual.valor / anterior.valor - 1) * 100
    : null;
  // O mês de referência é o MESMO para os três cards. Cada módulo no seu próprio último mês daria
  // números mais "cheios", mas que não somam - e o card de Patrimônio Global deixaria de ser a
  // soma dos outros dois na mesma tela.
  const modulos: Record<Modulo, number | null> = { caixa: null, investimentos: null };
  if (atual) {
    const [ano, mes] = atual.data.split("-").map(Number);
    const doAno = p.anos.find((a) => a.ano === ano);
    if (doAno) {
      modulos.caixa = doAno.subtotais.caixa[mes - 1];
      modulos.investimentos = doAno.subtotais.investimentos[mes - 1];
    }
  }
  return { atual, anterior, modulos, variacaoPct };
}
