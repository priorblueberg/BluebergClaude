/**
 * Os pares de migração de fundo do usuário: quem veio de quem, e quando.
 *
 * A migração grava duas movimentações ligadas por `transferencia_id` - "Migração (saída)" na
 * posição antiga e "Migração (entrada)" na nova. Aqui elas voltam a ser um par, para a carteira
 * mostrar a posição anterior DENTRO da atual em vez de duas linhas soltas do mesmo investimento
 * (Daniel, 02/10/2026).
 */
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { TIPO_MIGRACAO_ENTRADA, TIPO_MIGRACAO_SAIDA } from "@/lib/posicaoDeFundo";
import type { ParDeMigracao } from "@/lib/agruparMigracoes";

export function useMigracoesDeFundo(): ParDeMigracao[] {
  const { user } = useAuth();
  const [pares, setPares] = useState<ParDeMigracao[]>([]);

  useEffect(() => {
    if (!user) { setPares([]); return; }
    let vivo = true;
    (async () => {
      const { data } = await supabase
        .from("movimentacoes")
        .select("codigo_custodia, tipo_movimentacao, transferencia_id, data")
        .eq("user_id", user.id)
        .not("transferencia_id", "is", null)
        .in("tipo_movimentacao", [TIPO_MIGRACAO_SAIDA, TIPO_MIGRACAO_ENTRADA]);
      if (!vivo) return;

      type Ponta = { saida?: string; entrada?: string; data: string };
      const porTransferencia = new Map<string, Ponta>();
      for (const m of (data || []) as any[]) {
        const id = String(m.transferencia_id);
        const atual: Ponta = porTransferencia.get(id) ?? { data: m.data };
        if (m.tipo_movimentacao === TIPO_MIGRACAO_SAIDA) atual.saida = String(m.codigo_custodia);
        else atual.entrada = String(m.codigo_custodia);
        porTransferencia.set(id, atual);
      }

      setPares([...porTransferencia.values()]
        // Par incompleto (uma ponta apagada à mão) não vira agrupamento.
        .filter((p) => p.saida && p.entrada && p.saida !== p.entrada)
        .map((p) => ({ antecessor: p.saida!, sucessor: p.entrada!, data: p.data })));
    })();
    return () => { vivo = false; };
  }, [user]);

  return pares;
}
