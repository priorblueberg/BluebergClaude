import { useMemo, useState } from "react";
import { percentualDoCdiPorCodigo } from "@/lib/detalheDaPosicao";
import { useCarteiraTesouroDireto } from "@/hooks/useCarteiraRF";
import CarteiraCategoriaView, { type LinhaCarteira } from "@/components/CarteiraCategoriaView";
import PosicaoDetalheDialog from "@/components/PosicaoDetalheDialog";
import { useAuth } from "@/hooks/useAuth";
import { useDataReferencia } from "@/contexts/DataReferenciaContext";
import { useDetalheDaLamina } from "@/hooks/useDetalheDaLamina";

/**
 * Lâmina de Tesouro Direto: a MESMA da de Renda Fixa (Daniel, 14/12/2026).
 *
 * Os três títulos do Daniel são NTN-B Principal marcadas NA CURVA - IPCA mais a taxa do negócio -
 * porque nenhum dos vencimentos (15/05/2029, 15/02/2030, 15/05/2032) é ofertado no Tesouro Direto
 * de varejo, que é o que o Tesouro Transparente publica. Por isso rodam nos motores de renda fixa
 * já validados, e não no `tesouroEngine`, que marca por PU e espera papel do primário de varejo.
 */
export default function CarteiraTesouroDiretoPage() {
  const { carteiraInfo, carteiraRows, allProductRows, productList, cdiRecords, calendario, periodo, loading } = useCarteiraTesouroDireto();
  const { user } = useAuth();
  const { dataReferenciaISO, applyDataReferencia } = useDataReferencia();
  const [codigoAberto, setCodigoAberto] = useState<string | null>(null);
  const detalhe = useDetalheDaLamina({
    codigo: codigoAberto, productList, allProductRows, calendario, cdiRecords,
    dataGlobal: periodo?.dataGlobal ?? dataReferenciaISO,
  });

  const sobreCdi = useMemo(
    () => percentualDoCdiPorCodigo(productList, cdiRecords, periodo?.dataGlobal ?? dataReferenciaISO),
    [productList, cdiRecords, periodo, dataReferenciaISO],
  );

  const linhas: LinhaCarteira[] = productList.filter((p) => p.existiuNaJanela !== false).map((p) => ({
    chave: String(p.analysisProduct.codigo_custodia),
    nome: p.nome,
    detalhe: null,
    custodiante: p.custodiante,
    patrimonio: p.valorAtualizado,
    ganho: p.ganhoFinanceiro,
    rentabilidade: p.rentabilidade,
    sobreCdi: sobreCdi.get(String(p.analysisProduct.codigo_custodia)) ?? null,
    ativo: p.ativo,
    lingueta: p.lingueta,
  }));

  return (
    <>
      <CarteiraCategoriaView
        titulo="Tesouro Direto"
        labelSerie="Tesouro Direto"
        labelColuna="Título"
        tituloTabela="Títulos na carteira"
        carteiraInfo={carteiraInfo}
        periodo={periodo}
        carteiraRows={carteiraRows}
        allProductRows={allProductRows}
        cdiRecords={cdiRecords}
        linhas={linhas}
        loading={loading}
        mensagemVazio="Nenhum título público na carteira. Cadastre a primeira compra para acompanhar a posição diária."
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
