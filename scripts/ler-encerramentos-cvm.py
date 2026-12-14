"""Le na CVM (SGF, aba Encerramento) o motivo do cancelamento de cada fundo cancelado do catalogo.

O texto livre do administrador e a unica fonte publica que diz para onde foram os cotistas de um
fundo incorporado (decisao do Daniel em 13/09/2026: opcao A, antecessor + migracao automatica).

Uso:
  python scripts/ler-encerramentos-cvm.py <arquivo com os CNPJs> <saida.jsonl>

O arquivo de entrada pode ser qualquer texto que contenha "cnpj_classe":"<14 digitos>" (e,
opcionalmente, "data_inicio_situacao"). A saida e JSONL, uma linha por CNPJ; rodar de novo retoma
de onde parou e refaz so os que deram erro. O SGF bloqueia (HTTP 429) com pedidos em sequencia, por
isso o intervalo cresce a cada bloqueio.
"""
import json
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

BASE = "https://web.cvm.gov.br/app/fundosweb/"
CABECALHOS = {"Content-Type": "application/json", "Accept": "application/json", "User-Agent": "Mozilla/5.0"}
INTERVALO_INICIAL = 6.0
INTERVALO_MAXIMO = 30.0


def ler_cnpjs(caminho):
    texto = open(caminho, encoding="utf-8", errors="replace").read().replace('\\"', '"')
    vistos, ordem = set(), []
    for m in re.finditer(r'"cnpj_classe":"(\d{14})"', texto):
        if m.group(1) not in vistos:
            vistos.add(m.group(1))
            ordem.append(m.group(1))
    return ordem


def ja_lidos(caminho):
    feitos = {}
    try:
        for linha in open(caminho, encoding="utf-8"):
            if linha.strip():
                r = json.loads(linha)
                feitos[r["cnpj"]] = r
    except FileNotFoundError:
        pass
    return {c for c, r in feitos.items() if r.get("status") in ("ok", "nao_encontrado")}


class Cliente:
    def __init__(self):
        self.intervalo = INTERVALO_INICIAL
        self.ultimo = 0.0

    def pedir(self, caminho, corpo=None):
        for tentativa in range(6):
            espera = self.intervalo - (time.time() - self.ultimo)
            if espera > 0:
                time.sleep(espera)
            dados = json.dumps(corpo).encode() if corpo is not None else None
            req = urllib.request.Request(BASE + caminho, data=dados, headers=CABECALHOS,
                                         method="POST" if corpo is not None else "GET")
            self.ultimo = time.time()
            try:
                with urllib.request.urlopen(req, timeout=60) as r:
                    return json.loads(r.read().decode("utf-8") or "null")
            except urllib.error.HTTPError as e:
                if e.code == 429:
                    self.intervalo = min(INTERVALO_MAXIMO, self.intervalo + 2)
                    print(f"  429: pausa de 90 s, intervalo agora {self.intervalo:.0f} s", flush=True)
                    time.sleep(90)
                    continue
                raise RuntimeError(f"HTTP {e.code}")
            except (urllib.error.URLError, TimeoutError) as e:
                time.sleep(30 * (tentativa + 1))
                ultimo_erro = str(e)
                continue
        raise RuntimeError("sem resposta depois de 6 tentativas")


def ler_um(cliente, cnpj):
    busca = cliente.pedir("fundos/nao/adaptados/consultar/obter/registros/por/filtro", {"filtro": {
        "numeroRegistro": cnpj, "instituicaoAdministradora": {},
        "tiposSituacaoRegistro": [], "tiposSituacoesConcessaoRegistro": []}})
    itens = busca if isinstance(busca, list) else []
    itens = [i for i in itens if isinstance(i, dict) and i.get("numeroRegistro") == cnpj]
    if not itens:
        return {"status": "nao_encontrado"}
    cancelados = [i for i in itens if (i.get("tipoSituacaoRegistro") or {}).get("descricao") == "Cancelado"]
    item = (cancelados or itens)[0]
    r = {
        "status": "ok",
        "id_sgf": item.get("id"),
        "codigo_cvm": item.get("codigoCVM"),
        "denominacao": (item.get("denominacaoSocialFundo") or "").strip(),
        "administrador": (item.get("denominacaoSocialInstituicaoAdministradora") or "").strip(),
        "situacao": (item.get("tipoSituacaoRegistro") or {}).get("descricao"),
        "registros_no_sgf": len(itens),
    }
    enc = cliente.pedir(f"fundos/encerrar/obter/encerramento/{item.get('id')}")
    if isinstance(enc, dict):
        motivo = enc.get("motivoCancelamento") or {}
        r.update({
            "motivo_id": motivo.get("id"),
            "motivo_descricao": motivo.get("descricao"),
            "data_encerramento": enc.get("dataEncerramento"),
            "texto": enc.get("motivo"),
        })
    else:
        r["sem_encerramento"] = True
    return r


def main():
    entrada, saida = sys.argv[1], sys.argv[2]
    cnpjs = ler_cnpjs(entrada)
    feitos = ja_lidos(saida)
    faltam = [c for c in cnpjs if c not in feitos]
    print(f"{len(cnpjs)} CNPJs, {len(feitos)} ja lidos, {len(faltam)} a ler", flush=True)
    cliente = Cliente()
    with open(saida, "a", encoding="utf-8") as arq:
        for n, cnpj in enumerate(faltam, 1):
            try:
                r = ler_um(cliente, cnpj)
            except Exception as e:  # noqa: BLE001 - a linha de erro e refeita na proxima rodada
                r = {"status": "erro", "erro": str(e)}
            r = {"cnpj": cnpj, **r, "lido_em": datetime.now(timezone.utc).isoformat(timespec="seconds")}
            arq.write(json.dumps(r, ensure_ascii=False) + "\n")
            arq.flush()
            if n % 25 == 0 or r["status"] != "ok":
                print(f"{n}/{len(faltam)} {cnpj} {r['status']} intervalo {cliente.intervalo:.0f} s", flush=True)
    print("fim", flush=True)


if __name__ == "__main__":
    main()
