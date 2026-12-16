/**
 * Shared utility – builds DetailRow[] from engine rows + CDI records.
 * Used by AnaliseIndividualPage and CarteiraRendaFixaPage.
 */

import { CdiRecord } from "./cdiCalculations";
import { DetailRow } from "@/components/RentabilidadeDetailTable";

interface EngineRowLike {
  data: string;
  diaUtil: boolean;
  liquido: number;
  aplicacoes: number;
  resgates: number;
  jurosPago?: number;
  saldoCotas: number;
  ganhoAcumulado: number;
  ganhoDiario: number;
  rentabilidadeDiaria: number | null;
  rentDiariaPct?: number;
}

/** % do CDI de um periodo, sem arredondar; null sem CDI no periodo. */
function percentualDoCdi(rent: number | undefined, cdi: number | undefined): number | null {
  return rent != null && cdi != null && cdi > 0 ? (rent / cdi) * 100 : null;
}

function calcFatorDiarioCdi(taxaAnual: number): number {
  return Math.pow(taxaAnual / 100 + 1, 1 / 252) - 1;
}

export function buildDetailRowsFromEngine(
  dailyRows: EngineRowLike[],
  cdiRecords: CdiRecord[],
  dataInicio: string,
  pagamento?: string | null,
): DetailRow[] {
  if (dailyRows.length === 0) return [];

  // Determine which daily rent field to use
  const useRentAcum2 = pagamento != null && pagamento !== "No Vencimento";

  const cdiMap = new Map<string, CdiRecord>();
  cdiRecords.forEach(r => cdiMap.set(r.data, r));

  // Meses e anos cujo percentual nao existe: ver "GANHO SEM BASE" no laco abaixo.
  const semBaseMeses = new Set<string>();
  const semBaseAnos = new Set<number>();

  let cdiFatorMensal = 1;
  let cdiFatorAnual = 1;
  let currentMonth = -1;
  let currentYear = -1;

  const rentMonthly = new Map<number, Map<number, number>>();
  const cdiMonthly = new Map<number, Map<number, number>>();
  const patrimonioMonthly = new Map<number, Map<number, number>>();
  const ganhoMensalMonthly = new Map<number, Map<number, number>>();
  const ganhoAnualMap = new Map<number, number>();
  const rentYearly = new Map<number, number>();
  const cdiYearly = new Map<number, number>();

  let rentFatorMensal = 1;
  let rentFatorAnual = 1;

  let patrimonioFimMesAnterior = 0;
  let patrimonioInicioAno = 0;
  let aplicacoesMes = 0;
  let resgatesMes = 0;
  let aplicacoesAno = 0;
  let resgatesAno = 0;
  let ganhoDiarioMes = 0;
  let ganhoDiarioAno = 0;
  let ganhoDiarioAcum = 0;
  let prevRowLiquido = 0;

  for (let idx = 0; idx < dailyRows.length; idx++) {
    const row = dailyRows[idx];
    const rowJurosPago = row.jurosPago ?? 0;
    const totalOutflow = row.resgates + rowJurosPago;
    // O último dia, com a posição já zerada, entra quando saiu dinheiro (vencimento, resgate)
    // ou quando houve RESULTADO nele. A segunda metade faltava, e só aparece em posição que
    // zera por variação de valor em vez de resgate: a trava de opções de balcão de 2026
    // perdia R$ 2.665,00 em 30/04 sem um centavo sair da conta, o dia era descartado aqui, e
    // a tabela mensal fechava o ano com um ganho de R$ 2.665,00 que a lâmina de Investimentos
    // (que soma o dia normalmente) não tinha.
    const isVencimentoDay = idx === dailyRows.length - 1 && row.liquido === 0
      && (totalOutflow > 0 || Math.abs(row.ganhoDiario) > 0.005);
    if (row.saldoCotas === 0 && row.liquido === 0 && !isVencimentoDay) {
      prevRowLiquido = row.liquido;
      continue;
    }

    const dt = new Date(row.data + "T00:00:00");
    const m = dt.getMonth();
    const y = dt.getFullYear();

    if (currentMonth === -1) {
      currentMonth = m;
      currentYear = y;
      patrimonioFimMesAnterior = 0;
      patrimonioInicioAno = 0;
      aplicacoesMes = 0;
      resgatesMes = 0;
      aplicacoesAno = 0;
      resgatesAno = 0;
      ganhoDiarioMes = 0;
      ganhoDiarioAno = 0;
    } else if (m !== currentMonth) {
      patrimonioFimMesAnterior = (() => {
        const pMap = patrimonioMonthly.get(currentYear);
        return pMap?.get(currentMonth) ?? row.liquido;
      })();
      rentFatorMensal = 1;
      cdiFatorMensal = 1;
      aplicacoesMes = 0;
      resgatesMes = 0;
      ganhoDiarioMes = 0;
      currentMonth = m;
      if (y !== currentYear) {
        patrimonioInicioAno = patrimonioFimMesAnterior;
        rentFatorAnual = 1;
        cdiFatorAnual = 1;
        aplicacoesAno = 0;
        resgatesAno = 0;
        ganhoDiarioAno = 0;
        currentYear = y;
      }
    }

    aplicacoesMes += row.aplicacoes;
    resgatesMes += totalOutflow;
    aplicacoesAno += row.aplicacoes;
    resgatesAno += totalOutflow;
    ganhoDiarioMes += row.ganhoDiario;
    ganhoDiarioAno += row.ganhoDiario;
    ganhoDiarioAcum += row.ganhoDiario;

    let dailyRent: number;
    if (useRentAcum2) {
      if (row.diaUtil && prevRowLiquido > 0.01) {
        dailyRent = row.ganhoDiario / (prevRowLiquido + row.aplicacoes);
      } else {
        dailyRent = 0;
      }
    } else {
      dailyRent = row.rentabilidadeDiaria ?? 0;
    }

    // GANHO SEM BASE: a vespera estava zerada, nada foi aplicado, e ainda assim o dia teve
    // resultado. Nao ha denominador - o percentual nao e zero, e indefinido. Os dois ramos
    // acima devolvem 0 nesse caso, e o 0 mentia duas vezes: escondia o ganho e deixava a
    // PERDA posterior entrar sozinha com base cheia. A trava de opcoes de balcao de 2026
    // fechava o ano em -100,00% tendo ganho e perdido exatamente os mesmos R$ 2.665,00.
    //
    // O mes em que isso acontece vira "-". Os outros meses seguem medidos: marco subir de
    // 520 para 2.665 sao 412,50% de verdade. Quem nao sobrevive e todo acumulado que
    // ENGLOBA o mes cego - No Ano e Acumulado -, porque multiplicar por (1 + 0) trata o
    // ganho como se nao tivesse existido. Mesma regra de `rentIndefinida` no
    // carteiraRendaFixaEngine, aplicada aqui na granularidade do mes.
    if (dailyRent === 0 && Math.abs(row.ganhoDiario) > 0.005
        && prevRowLiquido + row.aplicacoes <= 0.01) {
      semBaseMeses.add(`${y}-${m}`);
      semBaseAnos.add(y);
    }

    if (dailyRent !== 0) {
      rentFatorMensal *= 1 + dailyRent;
      rentFatorAnual *= 1 + dailyRent;
    }

    prevRowLiquido = row.liquido;

    // Dia util sem CDI publicado NAO acumula benchmark. Nao e simetrico com o produto, e o
    // motivo e a regra D+1 produto / D0 benchmark: o titulo no dia D rende com o CDI de
    // D-1, que ja existe, entao ele anda sem precisar da taxa do proprio dia; o benchmark
    // no dia D precisa da taxa de D, e sem ela fica parado.
    //
    // Medido no Gorila em 2026-09-01, dia util cujo CDI so sai em 02/09: o portfolio rendeu
    // 0,0292% e o CDI do mes de setembro veio 0,000000% - zero exato, nao arredondamento.
    // O acumulado dele fecha em 38,6376%, que e a serie sem o dia repetido.
    const cdiRec = cdiMap.get(row.data);
    if (cdiRec && row.diaUtil) {
      const fd = calcFatorDiarioCdi(cdiRec.taxa_anual);
      cdiFatorMensal *= 1 + fd;
      cdiFatorAnual *= 1 + fd;
    }

    if (!rentMonthly.has(y)) rentMonthly.set(y, new Map());
    rentMonthly.get(y)!.set(m, (rentFatorMensal - 1) * 100);

    if (!cdiMonthly.has(y)) cdiMonthly.set(y, new Map());
    cdiMonthly.get(y)!.set(m, (cdiFatorMensal - 1) * 100);

    if (!patrimonioMonthly.has(y)) patrimonioMonthly.set(y, new Map());
    patrimonioMonthly.get(y)!.set(m, row.liquido);

    if (!ganhoMensalMonthly.has(y)) ganhoMensalMonthly.set(y, new Map());
    ganhoMensalMonthly.get(y)!.set(m, parseFloat(ganhoDiarioMes.toFixed(2)));

    ganhoAnualMap.set(y, parseFloat(ganhoDiarioAno.toFixed(2)));
    rentYearly.set(y, (rentFatorAnual - 1) * 100);
    cdiYearly.set(y, (cdiFatorAnual - 1) * 100);
  }

  const years = Array.from(new Set([...rentMonthly.keys(), ...cdiMonthly.keys()])).sort();
  const rows: DetailRow[] = [];
  let acumCego = false;
  let rentFatorAcum = 1;
  let cdiFatorAcumRows = 1;

  const ganhoAcum = parseFloat(ganhoDiarioAcum.toFixed(2));

  for (const year of years) {
    const tMap = rentMonthly.get(year);
    const cMap = cdiMonthly.get(year);
    const pMap = patrimonioMonthly.get(year);
    const gMap = ganhoMensalMonthly.get(year);

    const patrimonioMs: (number | null)[] = [];
    const ganhoMs: (number | null)[] = [];
    const rentMs: (number | null)[] = [];
    const cdiMs: (number | null)[] = [];
    const percentualMs: (number | null)[] = [];

    for (let mm = 0; mm < 12; mm++) {
      const mesCego = semBaseMeses.has(`${year}-${mm}`);
      if (tMap?.has(mm) && !mesCego) {
        const pct = tMap.get(mm)!;
        rentMs.push(parseFloat(pct.toFixed(2)));
        rentFatorAcum *= 1 + pct / 100;
      } else {
        rentMs.push(null);
      }
      if (cMap?.has(mm)) {
        const pct = cMap.get(mm)!;
        cdiMs.push(parseFloat(pct.toFixed(2)));
        cdiFatorAcumRows *= 1 + pct / 100;
      } else {
        cdiMs.push(null);
      }
      // % do CDI com todas as casas: dividir os valores ja arredondados erra ate ~0,3 ponto.
      percentualMs.push(mesCego ? null : percentualDoCdi(tMap?.get(mm), cMap?.get(mm)));
      patrimonioMs.push(pMap?.has(mm) ? parseFloat(pMap.get(mm)!.toFixed(2)) : null);
      ganhoMs.push(gMap?.has(mm) ? parseFloat(gMap.get(mm)!.toFixed(2)) : null);
    }

    const anoCego = semBaseAnos.has(year);
    if (anoCego) acumCego = true;

    rows.push({
      year,
      patrimonioMonths: patrimonioMs,
      ganhoFinanceiroMonths: ganhoMs,
      rentabilidadeMonths: rentMs,
      cdiMonths: cdiMs,
      rentNoAno: rentYearly.has(year) && !anoCego ? parseFloat(rentYearly.get(year)!.toFixed(2)) : null,
      rentAcumulado: acumCego ? null : parseFloat(((rentFatorAcum - 1) * 100).toFixed(2)),
      cdiNoAno: cdiYearly.has(year) ? parseFloat(cdiYearly.get(year)!.toFixed(2)) : null,
      cdiAcumulado: parseFloat(((cdiFatorAcumRows - 1) * 100).toFixed(2)),
      cdiAcumuladoExato: (cdiFatorAcumRows - 1) * 100,
      ganhoNoAno: ganhoAnualMap.has(year) ? parseFloat(ganhoAnualMap.get(year)!.toFixed(2)) : null,
      ganhoAcumulado: ganhoAcum,
      percentualCdiMonths: percentualMs,
      percentualCdiNoAno: anoCego ? null : percentualDoCdi(rentYearly.get(year), cdiYearly.get(year)),
    });
  }

  return rows.reverse();
}

/**
 * Consolida as linhas diárias de todos os produtos numa única série e devolve
 * as DetailRow da carteira. Usado pela carteira de Renda Fixa e pelo dashboard
 * de Investimentos (lâmina Total), que precisam da mesma consolidação.
 */
export function buildCarteiraDetailRows(
  allProductRows: { data: string; diaUtil: boolean; liquido: number; aplicacoes: number; resgates: number; jurosPago: number; saldoCotas: number; ganhoDiario: number }[][],
  carteiraRows: { data: string; rentDiariaPct: number | null }[],
  cdiRecords: CdiRecord[],
  dataInicio: string,
  dataCalculo: string,
): DetailRow[] {
  if (allProductRows.length === 0) return [];

  const dateMap = new Map<string, any>();
  for (const prodRows of allProductRows) {
    for (const row of prodRows) {
      if (row.data < dataInicio || row.data > dataCalculo) continue;
      const existing = dateMap.get(row.data);
      if (existing) {
        existing.liquido += row.liquido;
        existing.aplicacoes += row.aplicacoes;
        existing.resgates += row.resgates;
        existing.jurosPago += row.jurosPago;
        existing.saldoCotas += row.saldoCotas;
        existing.ganhoDiario += row.ganhoDiario;
      } else {
        dateMap.set(row.data, {
          data: row.data,
          diaUtil: row.diaUtil,
          liquido: row.liquido,
          aplicacoes: row.aplicacoes,
          resgates: row.resgates,
          jurosPago: row.jurosPago,
          saldoCotas: row.saldoCotas,
          ganhoAcumulado: 0,
          ganhoDiario: row.ganhoDiario,
          rentabilidadeDiaria: null,
        });
      }
    }
  }

  const merged = Array.from(dateMap.values()).sort((a, b) => a.data.localeCompare(b.data));
  const carteiraMap = new Map<string, { rentDiariaPct: number | null }>();
  carteiraRows.forEach(r => carteiraMap.set(r.data, r));

  let ganhoAcum = 0;
  for (const row of merged) {
    ganhoAcum += row.ganhoDiario;
    row.ganhoAcumulado = ganhoAcum;
    const cr = carteiraMap.get(row.data);
    row.rentabilidadeDiaria = cr ? cr.rentDiariaPct : null;
  }

  return buildDetailRowsFromEngine(merged, cdiRecords, dataInicio);
}
