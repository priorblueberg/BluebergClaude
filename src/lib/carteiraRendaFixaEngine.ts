/**
 * Engine de Cálculo da Carteira de Renda Fixa (Simplificado)
 *
 * Colunas:
 * - Data, Dia Útil
 * - Líquido (1): soma de todos os títulos
 * - Líquido (2): soma de todos os títulos
 * - Rent. Diária (R$): soma da Rent. Diária (R$) de todos os títulos
 * - Rent. Diária (%): Rent. Diária (R$) / base consolidada do dia
 * - Rent. Acumulada (R$): acumulado da Rent. Diária (R$)
 * - Rent. Acumulada (%): composição (1+acum_anterior)*(1+diaria)-1
 *
 * GANHO SEM BASE. Um dia com ganho e base zero não entra na composição - não existe
 * percentual sobre nada. Enquanto o ganho dessa posição some, a PERDA dela depois entra
 * normalmente, porque aí a base existe, e a série fecha com um percentual que só mediu metade
 * do caminho. Em 15/12/2026 isso apareceu na tela: a categoria Outros Ativos, com a trava de
 * opções que a XP marcou do nada em R$ 2.665,00 e zerou em seguida, aparecia com ganho de
 * R$ 0,00 e **-100,00%** de rentabilidade.
 *
 * Por isso a série marca `rentIndefinida` quando algum dia teve ganho sem base: o acumulado
 * em reais continua certo, e quem exibe percentual mostra ausência em vez de um número que
 * mediu só a descida. Só acende no caso patológico - uma posição que apareceu valendo algo
 * sem ter custado nada.
 */

import { DailyRow } from "./rendaFixaEngine";

export interface CarteiraRFRow {
  data: string;
  diaUtil: boolean;
  liquido: number;
  liquido2: number;
  rentDiariaRS: number;
  rentDiariaPct: number;
  rentAcumuladaRS: number;
  rentAcumuladaPct: number;
  /** true quando algum dia teve ganho sobre base zero: o percentual da série não mede tudo. */
  rentIndefinida: boolean;
}

export interface CarteiraRFInput {
  productRows: DailyRow[][];
  calendario: { data: string; dia_util: boolean }[];
  dataInicio: string;
  dataCalculo: string;
}

export function calcularCarteiraRendaFixa(input: CarteiraRFInput): CarteiraRFRow[] {
  const { productRows, calendario, dataInicio, dataCalculo } = input;

  // Build per-date aggregation maps from all products
  const dateAgg = new Map<string, {
    liquido: number;
    liquido2: number;
    aplicacoes: number;
    rentDiariaRS: number;
  }>();

  for (const rows of productRows) {
    for (const row of rows) {
      if (row.data < dataInicio || row.data > dataCalculo) continue;
      const existing = dateAgg.get(row.data) || { liquido: 0, liquido2: 0, aplicacoes: 0, rentDiariaRS: 0 };
      existing.liquido += row.liquido;
      existing.liquido2 += row.liquido2;
      existing.aplicacoes += row.aplicacoes;
      existing.rentDiariaRS += row.ganhoDiario;
      dateAgg.set(row.data, existing);
    }
  }

  const sorted = [...calendario]
    .filter(c => c.data >= dataInicio && c.data <= dataCalculo)
    .sort((a, b) => a.data.localeCompare(b.data));

  const result: CarteiraRFRow[] = [];
  let rentAcumuladaRS = 0;
  let rentAcumuladaPct = 0;
  let prevLiquido = 0;
  let rentIndefinida = false;

  for (const cal of sorted) {
    const agg = dateAgg.get(cal.data);

    if (!agg) {
      // No product data — carry forward
      result.push({
        data: cal.data,
        diaUtil: cal.dia_util,
        liquido: 0,
        liquido2: 0,
        rentDiariaRS: 0,
        rentDiariaPct: 0,
        rentAcumuladaRS,
        rentAcumuladaPct,
        rentIndefinida: false,
      });
      continue;
    }

    const { liquido, liquido2, aplicacoes, rentDiariaRS } = agg;

    // Segue a mesma base usada na composição diária consolidada da tabela de detalhe
    const baseRentabilidade = prevLiquido + aplicacoes;
    const rentDiariaPct = baseRentabilidade > 0.01 ? rentDiariaRS / baseRentabilidade : 0;
    if (baseRentabilidade <= 0.01 && Math.abs(rentDiariaRS) > 0.005) rentIndefinida = true;

    rentAcumuladaRS += rentDiariaRS;
    rentAcumuladaPct = (1 + rentAcumuladaPct) * (1 + rentDiariaPct) - 1;

    result.push({
      data: cal.data,
      diaUtil: cal.dia_util,
      liquido,
      liquido2,
      rentDiariaRS,
      rentDiariaPct,
      rentAcumuladaRS,
      rentAcumuladaPct,
      rentIndefinida: false,
    });

    prevLiquido = liquido;
  }

  // Só no fim se sabe se houve ganho sem base em algum dia da série.
  if (rentIndefinida) for (const r of result) r.rentIndefinida = true;

  return result;
}
