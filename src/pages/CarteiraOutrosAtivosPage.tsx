/**
 * Lâmina de Outros Ativos: posições cujo valor é digitado por data, sem série de mercado
 * (engine VALOR_CADASTRADO). Mesmo dashboard das outras categorias.
 */
import { useMemo, useState } from "react";
import { percentualDoCdiPorCodigo } from "@/lib/detalheDaPosicao";
import { useCarteiraValorCadastrado } from "@/hooks/useCarteiraValorCadastrado";
import CarteiraCategoriaView, { type LinhaCarteira } from "@/components/CarteiraCategoriaView";
import PosicaoDetalheDialog from "@/components/PosicaoDetalheDialog";
import { useAuth } from "@/hooks/useAuth";
import { useDataReferencia } from "@/contexts/DataReferenciaContext";
import { useDetalheDaLamina } from "@/hooks/useDetalheDaLamina";

const dataBR = (iso: string) => iso.split("-").reverse().join("/");

export default function CarteiraOutrosAtivosPage() {
  const { carteiraInfo, carteiraRows, allProductRows, posicoes, productList, calendario, periodo, loading } =
    useCarteiraValorCadastrado();
  const { user } = useAuth();
  const { dataReferenciaISO, applyDataReferencia } = useDataReferencia();
  const [codigoAberto, setCodigoAberto] = useState<string | null>(null);
  const detalhe = useDetalheDaLamina({
    codigo: codigoAberto, productList, allProductRows, calendario, cdiRecords: [],
    dataGlobal: periodo?.dataGlobal ?? dataReferenciaISO,
  });

  const sobreCdi = useMemo(
    () => percentualDoCdiPorCodigo(productList, [], periodo?.dataGlobal ?? dataReferenciaISO),
    [productList, periodo, dataReferenciaISO],
  );

  const linhas: LinhaCarteira[] = posicoes.filter((p) => p.existiuNaJanela !== false).map((p) => ({
    chave: p.codigo_custodia,
    nome: p.nome,
    // Diz desde quando o valor exibido está parado: tudo aqui é número digitado.
    detalhe: p.ativo && p.ultimoValorEm ? `valor de ${dataBR(p.ultimoValorEm)}` : null,
    custodiante: p.custodiante,
    patrimonio: p.patrimonio,
    ganho: p.ganho,
    rentabilidade: p.rentabilidade,
    sobreCdi: sobreCdi.get(String(p.codigo_custodia)) ?? null,
    ativo: p.ativo,
    lingueta: null,
  }));

  return (
    <>
      <CarteiraCategoriaView
        titulo="Outros Ativos"
        labelSerie="Outros Ativos"
        labelColuna="Posição"
        tituloTabela="Posições com valor cadastrado"
        carteiraInfo={carteiraInfo}
        periodo={periodo}
        carteiraRows={carteiraRows}
        allProductRows={allProductRows}
        cdiRecords={[]}
        linhas={linhas}
        loading={loading}
        mensagemVazio="Nenhuma posição com valor cadastrado."
        nota="O valor destas posições não vem de nenhuma série de mercado: é um número informado por data, e entre uma data e a seguinte o valor anterior é repetido. Serve para o que não tem preço público, como derivativo de balcão."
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
