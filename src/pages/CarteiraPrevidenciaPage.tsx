/**
 * Lamina de Previdencia: a MESMA da de Fundos de Investimentos (Daniel, 14/12/2026).
 * PGBL e VGBL sao cotas de um FIE, entao passam pelo motor FUNDO sem adaptacao; o que muda
 * e so a categoria das posicoes e os rotulos da tela.
 */
import { useMemo, useState } from "react";
import { percentualDoCdiPorCodigo } from "@/lib/detalheDaPosicao";
import { useCarteiraPrevidencia } from "@/hooks/useCarteiraFundos";
import CarteiraCategoriaView, { type LinhaCarteira } from "@/components/CarteiraCategoriaView";
import PosicaoDetalheDialog from "@/components/PosicaoDetalheDialog";
import AlertaFundoSemCota from "@/components/AlertaFundoSemCota";
import { useAuth } from "@/hooks/useAuth";
import { useDataReferencia } from "@/contexts/DataReferenciaContext";
import { useDetalheDeFundo } from "@/hooks/useDetalheDeFundo";
import { useMigracoesDeFundo } from "@/hooks/useMigracoesDeFundo";
import { agruparPorMigracao } from "@/lib/agruparMigracoes";

export default function CarteiraPrevidenciaPage() {
  const { carteiraInfo, carteiraRows, allProductRows, productList, cdiRecords, periodo, loading } = useCarteiraPrevidencia();
  const { user } = useAuth();
  const { dataReferenciaISO, applyDataReferencia } = useDataReferencia();
  // Clique no plano abre a mesma gaveta de detalhes da Posição Consolidada.
  const [codigoAberto, setCodigoAberto] = useState<string | null>(null);
  const { detalhe } = useDetalheDeFundo(codigoAberto);
  // Fundo que migrou de CNPJ: a posição anterior aparece dentro da atual (Daniel, 02/10/2026).
  const migracoes = useMigracoesDeFundo();

  // A mesma conta do % do CDI da gaveta: a rentabilidade do fundo sobre o CDI do periodo dele.
  const sobreCdi = useMemo(
    () => percentualDoCdiPorCodigo(productList, cdiRecords, periodo?.dataGlobal ?? dataReferenciaISO),
    [productList, cdiRecords, periodo, dataReferenciaISO],
  );

  const linhasSoltas: LinhaCarteira[] = productList.filter((p) => p.existiuNaJanela !== false).map((p) => ({
    chave: String(p.analysisProduct.codigo_custodia),
    sobreCdi: sobreCdi.get(String(p.analysisProduct.codigo_custodia)) ?? null,
    nome: p.nome,
    detalhe: null,
    // Fundo sem cota da CVM: "!" ao lado do nome, com encerrar ou migrar (Daniel, 12/09/2026).
    alerta: p.alertaSemCota ? <AlertaFundoSemCota alerta={p.alertaSemCota} /> : null,
    custodiante: p.custodiante,
    patrimonio: p.valorAtualizado,
    ganho: p.ganhoFinanceiro,
    rentabilidade: p.rentabilidade,
    ativo: p.ativo,
    lingueta: p.lingueta,
  }));

  const linhas: LinhaCarteira[] = useMemo(
    () => agruparPorMigracao(linhasSoltas, migracoes, (l) => l.chave)
      .map(({ linha, filhas }) => (filhas.length ? { ...linha, filhas } : linha)),
    [linhasSoltas, migracoes],
  );

  return (
    <>
    <CarteiraCategoriaView
      titulo="Previdência"
      labelSerie="Previdência"
      labelColuna="Plano"
      tituloTabela="Planos na carteira"
      carteiraInfo={carteiraInfo}
      periodo={periodo}
      carteiraRows={carteiraRows}
      allProductRows={allProductRows}
      cdiRecords={cdiRecords}
      linhas={linhas}
      loading={loading}
      mensagemVazio="Nenhum plano de previdência na carteira. Cadastre o primeiro aporte para acompanhar a posição diária."
      nota="A rentabilidade de cada plano é money-weighted: o aporte entra na base do próprio dia, então não infla o retorno do mês em que o dinheiro chegou. A linha do gráfico e os cards acima são time-weighted, a mesma convenção das demais carteiras."
      onClicarLinha={setCodigoAberto}
    />
    {codigoAberto && detalhe && user && (
      <PosicaoDetalheDialog
        open
        onClose={() => setCodigoAberto(null)}
        data={detalhe}
        userId={user.id}
        dataReferenciaISO={dataReferenciaISO}
        onDataChanged={() => applyDataReferencia()}
      />
    )}
    </>
  );
}
