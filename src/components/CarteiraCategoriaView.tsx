import { useMemo, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { useDataReferencia } from "@/contexts/DataReferenciaContext";
import { HistoricoRentabilidadeChart } from "@/components/HistoricoRentabilidadeChart";
import { useIbovespa } from "@/hooks/useIbovespa";
import { buildCdiSeries, buildIbovespaSeries, type CdiRecord } from "@/lib/cdiCalculations";
import { buildCarteiraDetailRows } from "@/lib/detailRowsBuilder";
import type { CarteiraRFRow } from "@/lib/carteiraRendaFixaEngine";
import type { DailyRow } from "@/lib/rendaFixaEngine";
import RentabilidadeDetailTable from "@/components/RentabilidadeDetailTable";
import PatrimonioChart, { serieDePatrimonio } from "@/components/PatrimonioChart";
import { Badge } from "@/components/ui/badge";
import type { PeriodoDaCarteira } from "@/lib/periodo";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";

export interface LinhaCarteira {
  chave: string;
  nome: string;
  /** Linha de apoio abaixo do nome, ex.: o saldo na moeda. */
  detalhe?: string | null;
  /** Aviso ao lado do nome, ex.: o "!" do fundo sem cota da CVM. */
  alerta?: ReactNode;
  custodiante: string;
  patrimonio: number;
  /** null quando a linha nao tem motor (so o valor em custodia). */
  ganho: number | null;
  rentabilidade: number | null;
  /** % do CDI no período da linha, com todas as casas. */
  sobreCdi?: number | null;
  ativo: boolean;
  /** Fim do periodo do produto quando ele termina antes da data global (lingueta cinza). */
  lingueta?: string | null;
  /**
   * Posicoes anteriores do mesmo investimento, que migrou de fundo: aparecem dentro desta ao
   * clique, em vez de ocuparem linha propria (Daniel, 02/10/2026). Ver `agruparPorMigracao`.
   */
  filhas?: LinhaCarteira[];
}

interface Props {
  titulo: string;
  /** Rótulo da série da carteira no gráfico e da coluna de nome na tabela. */
  labelSerie: string;
  labelColuna: string;
  tituloTabela: string;
  carteiraInfo: { data_inicio: string | null; data_calculo: string | null } | null;
  /** Periodo da carteira: o fim e a lingueta do total. */
  periodo?: PeriodoDaCarteira | null;
  carteiraRows: CarteiraRFRow[];
  allProductRows: DailyRow[][];
  cdiRecords: CdiRecord[];
  linhas: LinhaCarteira[];
  loading: boolean;
  mensagemVazio: string;
  nota?: string;
  /**
   * Clique na linha. Nas carteiras abre a gaveta da posição (a chave é o código de custódia); na de
   * Investimentos abre o dashboard da carteira da linha.
   */
  onClicarLinha?: (chave: string) => void;
  /** false na lista de carteiras, que não tem custodiante. */
  mostrarCustodiante?: boolean;
}

const fmtBrl = (v: number | null) =>
  v != null ? v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—";
const fmtPct = (v: number | null) => (v != null ? `${v.toFixed(2)}%` : "—");
const fmtData = (d: string | null) =>
  d ? new Date(d + "T00:00:00").toLocaleDateString("pt-BR") : "—";


/**
 * O modelo de dashboard de TODAS as carteiras (Daniel, 13/09/2026): Investimentos, Renda Fixa,
 * Fundos, Moedas e Ações. Cards, rentabilidade contra o CDI, patrimônio, tabela mensal e a lista.
 *
 * Nas carteiras a lista é de posições e o clique abre a gaveta de detalhes. Na de Investimentos a
 * lista é das carteiras, com o total de cada uma, e o clique abre o dashboard dela.
 *
 * Fica num componente só para as telas não virarem cópias, que foi como elas já divergiram antes.
 */
export default function CarteiraCategoriaView({
  titulo, labelSerie, labelColuna, tituloTabela,
  carteiraInfo, periodo, carteiraRows, allProductRows, cdiRecords, linhas, loading,
  mensagemVazio, nota, onClicarLinha, mostrarCustodiante = true,
}: Props) {
  const { dataReferenciaISO } = useDataReferencia();
  const [mostrarEncerrados, setMostrarEncerrados] = useState(true);

  // O benchmark do gráfico. Vem de hook próprio porque os hooks de carteira por categoria não
  // buscam o Ibovespa - só o de renda fixa busca.
  const ibovespaData = useIbovespa();

  const chartData = useMemo(() => {
    if (!carteiraInfo?.data_inicio || carteiraRows.length === 0) return [];
    const cdiSeries = buildCdiSeries(cdiRecords, carteiraInfo.data_inicio, carteiraInfo.data_calculo ?? undefined);
    const ibovSeries = buildIbovespaSeries(ibovespaData, carteiraInfo.data_inicio, carteiraInfo.data_calculo ?? undefined);
    const map = new Map<string, any>();
    for (const p of cdiSeries) map.set(p.data, { data: p.data, label: p.label, cdi_acumulado: p.cdi_acumulado });
    for (const r of carteiraRows) {
      // So dia util no grafico (ver AppPages).
      if (!r.diaUtil) continue;
      if (r.liquido <= 0 && r.liquido2 <= 0) continue;
      const label = new Date(r.data + "T00:00:00").toLocaleDateString("pt-BR");
      const atual = map.get(r.data) || { data: r.data, label };
      atual.carteira_acumulado = parseFloat((r.rentAcumuladaPct * 100).toFixed(4));
      map.set(r.data, atual);
    }
    for (const [data, valor] of ibovSeries) {
      const atual = map.get(data);
      if (atual) atual.ibovespa_acumulado = valor;
    }
    return Array.from(map.values()).sort((a, b) => a.data.localeCompare(b.data));
  }, [carteiraRows, cdiRecords, carteiraInfo, ibovespaData]);

  const patrimonioChartData = useMemo(
    () => serieDePatrimonio(carteiraRows, dataReferenciaISO),
    [carteiraRows, dataReferenciaISO],
  );

  const detailRows = useMemo(() => {
    if (!carteiraInfo?.data_inicio || !carteiraInfo?.data_calculo) return [];
    return buildCarteiraDetailRows(
      allProductRows, carteiraRows, cdiRecords,
      carteiraInfo.data_inicio, carteiraInfo.data_calculo,
    );
  }, [allProductRows, carteiraRows, cdiRecords, carteiraInfo]);

  const resumo = useMemo(() => {
    let patrimonio: number | null = null;
    let rent: number | null = null;
    let ganho: number | null = null;
    for (let i = carteiraRows.length - 1; i >= 0; i--) {
      if (carteiraRows[i].data <= dataReferenciaISO) {
        patrimonio = carteiraRows[i].liquido;
        // Série que teve ganho sobre base zero não tem percentual: ele só mediria a queda
        // posterior (ver `rentIndefinida` em carteiraRendaFixaEngine). O ganho em R$ fica.
        rent = carteiraRows[i].rentIndefinida ? null : carteiraRows[i].rentAcumuladaPct * 100;
        ganho = carteiraRows[i].rentAcumuladaRS;
        break;
      }
    }
    const cdiAcum = detailRows.length > 0 ? detailRows[0].cdiAcumulado : null;
    // % do CDI com todas as casas; arredondar antes de dividir erra a segunda casa (102,36 x 102,37).
    const cdiExato = detailRows.length > 0 ? (detailRows[0].cdiAcumuladoExato ?? cdiAcum) : null;
    const sobreCdi = rent != null && cdiExato ? (rent / cdiExato) * 100 : null;
    return { patrimonio, ganho, rent, cdiAcum, sobreCdi };
  }, [carteiraRows, detailRows, dataReferenciaISO]);

  // A posicao que migrou segue a mesma regra de "Mostrar encerrados" da mae: ela e sempre encerrada.
  const visiveis = useMemo(() => {
    const cabe = (l: LinhaCarteira) => mostrarEncerrados || l.ativo;
    return linhas
      .filter(cabe)
      .sort((a, b) => b.patrimonio - a.patrimonio)
      .map((l) => ({ ...l, filhas: (l.filhas ?? []).filter(cabe) }));
  }, [linhas, mostrarEncerrados]);

  const [gruposAbertos, setGruposAbertos] = useState<Set<string>>(new Set());
  const alternarGrupo = (chave: string) => setGruposAbertos((s) => {
    const novo = new Set(s);
    if (novo.has(chave)) novo.delete(chave); else novo.add(chave);
    return novo;
  });

  if (loading) return <p className="text-sm text-muted-foreground">Carregando...</p>;

  if (!carteiraInfo || linhas.length === 0) {
    return (
      <div className="space-y-2">
        <h1 className="text-lg font-semibold text-foreground">{titulo}</h1>
        <p className="text-sm text-muted-foreground">{mensagemVazio}</p>
      </div>
    );
  }

  const cards = [
    { label: "Patrimônio", value: fmtBrl(resumo.patrimonio) },
    { label: "Ganho Financeiro", value: fmtBrl(resumo.ganho) },
    { label: "Rentabilidade", value: fmtPct(resumo.rent) },
    // Sem o card "CDI Acumulado" (Daniel, 13/09/2026): o % do CDI ja compara com ele.
    { label: "% do CDI", value: fmtPct(resumo.sobreCdi) },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-semibold text-foreground">{titulo}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {/* Sem lingueta (Daniel, 14/12/2026): a data final ja esta escrita aqui ao lado, e a
              tag "ate 11/12" so repetia o que a propria frase diz. */}
          Período de Análise: de {fmtData(carteiraInfo.data_inicio)} a {fmtData(carteiraInfo.data_calculo)}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="rounded-lg border border-border bg-card p-4 shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{c.label}</p>
            <p className="mt-2 text-lg font-bold text-foreground">{c.value}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <HistoricoRentabilidadeChart
          dados={chartData}
          chaveSerie="carteira_acumulado"
          rotuloSerie={labelSerie}
        />

        <PatrimonioChart dados={patrimonioChartData} comEspacador={false} />
      </div>

      <RentabilidadeDetailTable rows={detailRows} tituloLabel={titulo} />

      <div className="rounded-md border border-border bg-card p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground">{tituloTabela}</h2>
          <button
            onClick={() => setMostrarEncerrados((v) => !v)}
            className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground hover:bg-muted"
          >
            {mostrarEncerrados ? "Ocultar encerrados" : "Mostrar encerrados"}
          </button>
        </div>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{labelColuna}</TableHead>
                {mostrarCustodiante && <TableHead>Custodiante</TableHead>}
                <TableHead className="text-right">Patrimônio</TableHead>
                <TableHead className="text-right">Ganho Financeiro</TableHead>
                <TableHead className="text-right">Rentabilidade</TableHead>
                <TableHead className="text-right">% do CDI</TableHead>
                <TableHead className="text-center">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visiveis.flatMap((l) => {
                const aberto = gruposAbertos.has(l.chave);
                const celulas = (x: LinhaCarteira, filha: boolean) => (
                  <>
                    <TableCell className={`max-w-[320px] ${filha ? "pl-10 font-normal" : "font-medium"}`}>
                      <span className="flex min-w-0 items-center gap-1.5">
                        {!filha && (l.filhas?.length ?? 0) > 0 && (
                          <button
                            type="button"
                            aria-label={aberto ? "Fechar posições anteriores" : "Ver posições anteriores"}
                            onClick={(e) => { e.stopPropagation(); alternarGrupo(l.chave); }}
                            className="shrink-0 text-muted-foreground hover:text-foreground"
                          >
                            <ChevronRight className={`h-3.5 w-3.5 transition-transform duration-200 ${aberto ? "rotate-90" : ""}`} />
                          </button>
                        )}
                        <span className="truncate">{x.nome}</span>
                        {x.alerta}
                        {!filha && (l.filhas?.length ?? 0) > 0 && (
                          <span className="shrink-0 whitespace-nowrap rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            veio de {l.filhas!.length === 1 ? "outro fundo" : `${l.filhas!.length} fundos`}
                          </span>
                        )}
                      </span>
                      {x.detalhe && <span className="block text-xs text-muted-foreground">{x.detalhe}</span>}
                    </TableCell>
                    {mostrarCustodiante && (
                      <TableCell className="max-w-[220px] truncate text-muted-foreground">{x.custodiante}</TableCell>
                    )}
                    <TableCell className="text-right">{fmtBrl(x.patrimonio)}</TableCell>
                    <TableCell className="text-right">{fmtBrl(x.ganho)}</TableCell>
                    <TableCell className="text-right">{fmtPct(x.rentabilidade)}</TableCell>
                    <TableCell className="text-right">{fmtPct(x.sobreCdi ?? null)}</TableCell>
                    {/* Sem lingueta de data por linha (Daniel, 14/12/2026): a data final do
                        calculo ja aparece no "Periodo de Analise" no topo da pagina, e repeti-la
                        em cada linha so polui a coluna de status. */}
                    <TableCell className="whitespace-nowrap text-center">
                      <Badge variant={x.ativo ? "default" : "secondary"}>{x.ativo ? "Ativo" : "Encerrado"}</Badge>
                    </TableCell>
                  </>
                );
                return [
                  <TableRow
                    key={l.chave}
                    className={onClicarLinha ? "cursor-pointer" : undefined}
                    onClick={onClicarLinha ? () => onClicarLinha(l.chave) : undefined}
                  >
                    {celulas(l, false)}
                  </TableRow>,
                  // A mesma posição em outro fundo, antes da migração: só aparece ao abrir.
                  ...(aberto ? (l.filhas ?? []).map((f) => (
                    <TableRow
                      key={f.chave}
                      className={`bg-muted/20 ${onClicarLinha ? "cursor-pointer" : ""}`}
                      onClick={onClicarLinha ? () => onClicarLinha(f.chave) : undefined}
                    >
                      {celulas(f, true)}
                    </TableRow>
                  )) : []),
                ];
              })}
            </TableBody>
          </Table>
        </div>
        {nota && <p className="mt-3 text-xs text-muted-foreground">{nota}</p>}
      </div>
    </div>
  );
}
