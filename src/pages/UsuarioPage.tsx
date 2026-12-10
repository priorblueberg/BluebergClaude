import { useState } from "react";
import { KeyRound } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SENHA_MINIMA } from "@/lib/recuperacaoDeSenha";

/**
 * Informacoes Pessoais ("/usuario"): os dados da conta e a troca de senha.
 *
 * A troca pede a senha ATUAL. O Supabase deixaria trocar so com a sessao aberta, mas ai qualquer
 * um diante de um navegador logado tomaria a conta. A senha atual e conferida entrando de novo
 * com ela (signInWithPassword), e so entao a nova e gravada.
 */
export default function UsuarioPage() {
  const { user, profileName } = useAuth();
  const [atual, setAtual] = useState("");
  const [nova, setNova] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [salvando, setSalvando] = useState(false);

  const handleAlterarSenha = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email) return;
    if (nova.length < SENHA_MINIMA) {
      toast.error(`A nova senha precisa ter pelo menos ${SENHA_MINIMA} caracteres.`);
      return;
    }
    if (nova !== confirmacao) {
      toast.error("A nova senha e a confirmação não conferem.");
      return;
    }
    if (nova === atual) {
      toast.error("A nova senha precisa ser diferente da atual.");
      return;
    }

    setSalvando(true);
    try {
      const { error: eAtual } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: atual,
      });
      if (eAtual) {
        toast.error("Senha atual incorreta.");
        return;
      }
      const { error } = await supabase.auth.updateUser({ password: nova });
      if (error) {
        toast.error(error.message);
        return;
      }
      setAtual("");
      setNova("");
      setConfirmacao("");
      toast.success("Senha alterada.");
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-semibold text-foreground">Informações Pessoais</h1>
        <p className="text-xs text-muted-foreground">Dados de acesso da sua conta</p>
      </div>

      <Card className="max-w-lg">
        <CardHeader>
          <CardTitle className="text-sm">Conta</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {profileName && (
            <div className="flex justify-between gap-4">
              <span className="text-muted-foreground">Nome</span>
              <span className="text-foreground">{profileName}</span>
            </div>
          )}
          <div className="flex justify-between gap-4">
            <span className="text-muted-foreground">E-mail</span>
            <span className="text-foreground">{user?.email}</span>
          </div>
        </CardContent>
      </Card>

      <Card className="max-w-lg" id="senha">
        <CardHeader>
          <CardTitle className="text-sm">Alterar senha</CardTitle>
          <CardDescription>
            Confirme a senha atual e escolha a nova. Esqueceu a atual? Saia e use “Esqueci minha
            senha” na tela de login.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleAlterarSenha} className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs">Senha atual</Label>
              <Input
                type="password"
                autoComplete="current-password"
                value={atual}
                onChange={(e) => setAtual(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Nova senha</Label>
              <Input
                type="password"
                autoComplete="new-password"
                value={nova}
                onChange={(e) => setNova(e.target.value)}
                required
                minLength={SENHA_MINIMA}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Confirme a nova senha</Label>
              <Input
                type="password"
                autoComplete="new-password"
                value={confirmacao}
                onChange={(e) => setConfirmacao(e.target.value)}
                required
                minLength={SENHA_MINIMA}
              />
            </div>
            <button
              type="submit"
              disabled={salvando}
              className="inline-flex items-center gap-2 rounded-md bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50"
            >
              <KeyRound size={16} />
              {salvando ? "Salvando..." : "Alterar senha"}
            </button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
