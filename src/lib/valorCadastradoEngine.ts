/**
 * Motor de posição com valor cadastrado (engine VALOR_CADASTRADO).
 *
 * Para posição que não tem série de mercado nenhuma: o valor de cada data é um número
 * digitado, e entre uma data e a seguinte o motor REPETE o último valor conhecido.
 *
 * Nasceu em 15/12/2026 das duas estruturas de opções de balcão de 23/02/2026 - put comprada
 * e call vendida no mesmo strike sobre KLBN11 e MELI34, vencendo em 22/05/2026. Opção de
 * balcão não passa pela câmara da B3: não há preço público, e quem calcula o valor é a
 * corretora. A XP publicou R$ 520,00 em 28/02 e R$ 2.665,00 em 31/03 e marcou zero daí em
 * diante, com a ação R$ 3,73 ABAIXO do strike da put. Sem esses dois números, fevereiro e
 * março de 2026 fechavam R$ 520 e R$ 2.663 abaixo da XP.
 *
 * POR QUE NÃO REUSA O MOTOR DE FUNDO, como câmbio e ações fazem. Aqueles dois são quantidade
 * vezes preço, que é a conta do fundo com outro nome. Aqui não há quantidade nem preço: há o
 * valor da posição inteira. Forçar o motor de fundo exigiria inventar uma unidade - "1 cota
 * cujo valor é o valor da posição" - e aí o custo zero da estrutura viraria divisão por zero
 * na variação da cota logo no primeiro dia. A conta aqui é curta e sem cota; a regra de não
 * duplicar vale para a mesma matemática com outro nome, não para outra matemática.
 *
 * CARRY-FORWARD e não interpolação, a mesma convenção das séries de mercado atrasadas:
 * repetir o último valor não inventa movimento, interpolar inventaria.
 *
 * O GANHO é a variação do valor, tirando o que entrou e devolvendo o que saiu no dia.
 *
 * A RENTABILIDADE PERCENTUAL de uma posição que custou zero não existe, e dizer que é zero
 * também não resolve - a primeira versão deste motor caía numa assimetria que a tela mostrou
 * na hora: o ganho de +2.665 não entrava no percentual, porque a base da véspera era zero,
 * mas a queda de -2.665 entrava com a base cheia, e a posição aparecia com ganho de R$ 0,00 e
 * **-100,00%** de rentabilidade. Por isso, quando QUALQUER dia tem ganho sobre base zero, o
 * percentual da posição inteira é marcado como indefinido (`semBase`) e sai zerado: um
 * número que só mede metade do caminho mente mais do que a ausência dele.
 *
 * O ganho em REAIS continua certo em todos os casos, e é dele que a carteira vive: quem
 * consolida divide pelo patrimônio dele, não por este.
 */
import type { DailyRow } from "./rendaFixaEngine";

export interface ValorCadastrado {
  data: string;
  valor: number;
}

export interface ValorMovimentacao {
  data: string;
  tipo: string;
  /** Valor em reais do que entrou ou saiu. */
  valor: number;
}

export interface ValorCadastradoEngineInput {
  dataInicio: string;
  dataCalculo: string;
  calendario: { data: string; dia_util: boolean }[];
  /** Os valores digitados, em qualquer ordem. */
  valores: ValorCadastrado[];
  movimentacoes?: ValorMovimentacao[];
}

export interface ValorCadastradoDailyRow {
  data: string;
  diaUtil: boolean;
  /** O valor da posição no dia. */
  valor: number;
  /** true quando este dia repete o valor de uma data anterior. */
  repetido: boolean;
  /** true quando a posição teve ganho sem base: o percentual dela não é definível. */
  semBase: boolean;
  aplicacoes: number;
  resgates: number;
  valorInvestido: number;
  ganhoDiario: number;
  ganhoAcumulado: number;
  rentDiariaPct: number;
  rentabilidadeAcumuladaPct: number;
}

const ENTRADAS = new Set(["Compra", "Aplicação", "Aplicação Inicial"]);
const SAIDAS = new Set(["Venda", "Resgate", "Resgate Total"]);

export function calcularValorCadastradoDiario(
  input: ValorCadastradoEngineInput,
): ValorCadastradoDailyRow[] {
  const { dataInicio, dataCalculo, calendario } = input;

  const valores = [...input.valores].sort((a, b) => a.data.localeCompare(b.data));
  const movs = (input.movimentacoes ?? []).filter((m) => ENTRADAS.has(m.tipo) || SAIDAS.has(m.tipo));

  const dias = calendario
    .filter((c) => c.data >= dataInicio && c.data <= dataCalculo)
    .sort((a, b) => a.data.localeCompare(b.data));

  const rows: ValorCadastradoDailyRow[] = [];
  let iValor = 0;
  let valorAtual = 0;
  let temValor = false;
  let dataDoValor: string | null = null;
  let valorInvestido = 0;
  let ganhoAcumulado = 0;
  let rentAcumuladaPct = 0;
  let semBase = false;

  for (const dia of dias) {
    // Avança até o último valor cadastrado com data <= hoje; os dias seguintes o repetem.
    while (iValor < valores.length && valores[iValor].data <= dia.data) {
      valorAtual = valores[iValor].valor;
      dataDoValor = valores[iValor].data;
      temValor = true;
      iValor++;
    }

    const anterior = rows.length ? rows[rows.length - 1].valor : 0;

    let aplicacoes = 0;
    let resgates = 0;
    for (const m of movs) {
      if (m.data !== dia.data) continue;
      if (ENTRADAS.has(m.tipo)) aplicacoes += m.valor;
      else resgates += m.valor;
    }
    valorInvestido += aplicacoes - resgates;

    const valor = temValor ? valorAtual : 0;
    const ganhoDiario = valor - anterior - aplicacoes + resgates;
    ganhoAcumulado += ganhoDiario;

    // Sem base não há percentual: a posição que custou zero rende em reais, não em por cento.
    const base = anterior + aplicacoes;
    const rentDiariaPct = base > 0.005 ? ganhoDiario / base : 0;
    rentAcumuladaPct = (1 + rentAcumuladaPct) * (1 + rentDiariaPct) - 1;

    if (Math.abs(ganhoDiario) > 0.005 && base <= 0.005) semBase = true;

    rows.push({
      data: dia.data,
      diaUtil: dia.dia_util,
      valor,
      repetido: temValor && dataDoValor !== dia.data,
      semBase: false,
      aplicacoes,
      resgates,
      valorInvestido,
      ganhoDiario,
      ganhoAcumulado,
      rentDiariaPct,
      rentabilidadeAcumuladaPct: rentAcumuladaPct,
    });
  }

  // Segunda passada: só agora se sabe se a posição teve ganho sem base em algum dia.
  if (semBase) {
    for (const r of rows) {
      r.semBase = true;
      r.rentDiariaPct = 0;
      r.rentabilidadeAcumuladaPct = 0;
    }
  }

  return rows;
}

/** Linhas no formato que o motor de carteira consolida. */
export function valorCadastradoRowsToDailyRows(rows: ValorCadastradoDailyRow[]): DailyRow[] {
  return rows.map((r) => ({
    data: r.data,
    diaUtil: r.diaUtil,
    valorCota: r.valor,
    saldoCotas: r.valor > 0 ? 1 : 0,
    liquido: r.valor,
    valorCota2: r.valor,
    saldoCotas2: r.valor > 0 ? 1 : 0,
    liquido2: r.valor,
    aplicacoes: r.aplicacoes,
    qtdCotasCompra: 0,
    resgates: r.resgates,
    qtdCotasResgate: 0,
    ganhoDiario: r.ganhoDiario,
    ganhoAcumulado: r.ganhoAcumulado,
    rentabilidadeAcumuladaPct: r.rentabilidadeAcumuladaPct,
    cdiDiario: 0,
    multiplicador: 0,
    pagamentoJuros: 0,
    apoioCupom: 0,
    cupomAcumulado: 0,
    jurosPago: 0,
    valorInvestido: r.valorInvestido,
    resgateLimpo: r.resgates,
    precoUnitario: r.valor,
    qtdAplicacaoPU: 0,
    qtdResgatePU: 0,
    puJurosPeriodicos: 0,
    qtdAplicacao2: 0,
    qtdResgate2: 0,
    baseEconomica: r.valor,
    principalCorrigido: r.valor,
    aplicacaoExCupom: r.aplicacoes,
    resgateExCupom: r.resgates,
    rentabilidadeDiaria: null,
    rentDiariaPct: r.rentDiariaPct,
    rentAcumulada2: r.rentabilidadeAcumuladaPct,
  }));
}

export default { calcularValorCadastradoDiario, valorCadastradoRowsToDailyRows };
