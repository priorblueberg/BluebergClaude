import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import {
  SENHA_MINIMA,
  erroDoLinkDeRecuperacao,
  veioDoLinkDeRecuperacao,
} from "@/lib/recuperacaoDeSenha";

const CLASSE_INPUT =
  "h-12 rounded-xl border-[#d1dbe6] bg-[#f7f9fc] text-[#0a2540] placeholder:text-[#8da4bf] focus:border-[#0a5eb8] focus:ring-[#0a5eb8]";

/**
 * Rota publica "/redefinir-senha": onde cai o link do e-mail de "Esqueci minha senha".
 *
 * So aceita a troca quando a pagina foi aberta PELO LINK (sessao de recuperacao). Quem chega aqui
 * logado, digitando o endereco, nao troca a senha sem a atual: para isso existe o cartao
 * "Alterar senha" em Informacoes Pessoais, que pede a senha atual.
 */
const RedefinirSenhaPage = () => {
  const navigate = useNavigate();
  const [pronto, setPronto] = useState(veioDoLinkDeRecuperacao);
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [salvando, setSalvando] = useState(false);

  // Rede de seguranca: se o cliente terminar de ler o link depois de a pagina montar, ele avisa
  // pelo evento PASSWORD_RECOVERY.
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((evento) => {
      if (evento === "PASSWORD_RECOVERY") setPronto(true);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (senha.length < SENHA_MINIMA) {
      toast.error(`A senha precisa ter pelo menos ${SENHA_MINIMA} caracteres.`);
      return;
    }
    if (senha !== confirmacao) {
      toast.error("As duas senhas não conferem.");
      return;
    }
    setSalvando(true);
    const { error } = await supabase.auth.updateUser({ password: senha });
    setSalvando(false);
    if (error) {
      if (error.message?.toLowerCase().includes("different from the old")) {
        toast.error("A nova senha precisa ser diferente da anterior.");
      } else if (error.message?.toLowerCase().includes("session")) {
        toast.error("O link expirou. Peça um novo na tela de login.");
        setPronto(false);
      } else {
        toast.error(error.message);
      }
      return;
    }
    toast.success("Senha redefinida. Você já está conectado.");
    navigate("/carteira", { replace: true });
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-6 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-[#0a2540]">Redefinir senha</h1>
          <p className="mt-2 text-[#4a6580]">
            {pronto
              ? "Escolha uma nova senha para a sua conta."
              : "Abra esta página pelo link enviado ao seu e-mail."}
          </p>
        </div>

        {pronto ? (
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-2">
              <Label className="text-sm font-medium text-[#0a2540]">Nova senha</Label>
              <Input
                type="password"
                autoComplete="new-password"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                required
                minLength={SENHA_MINIMA}
                autoFocus
                className={CLASSE_INPUT}
              />
            </div>
            <div className="space-y-2">
              <Label className="text-sm font-medium text-[#0a2540]">Confirme a nova senha</Label>
              <Input
                type="password"
                autoComplete="new-password"
                value={confirmacao}
                onChange={(e) => setConfirmacao(e.target.value)}
                required
                minLength={SENHA_MINIMA}
                className={CLASSE_INPUT}
              />
            </div>
            <Button
              type="submit"
              className="h-12 w-full rounded-xl bg-[#0a5eb8] text-base font-semibold text-white hover:bg-[#084a92] shadow-lg shadow-[#0a5eb8]/20"
              disabled={salvando}
            >
              {salvando ? "Salvando..." : "Salvar nova senha"}
            </Button>
          </form>
        ) : (
          <div className="rounded-xl border border-[#d1dbe6] bg-[#f7f9fc] p-5 text-sm text-[#4a6580]">
            {erroDoLinkDeRecuperacao
              ? "Este link expirou ou já foi usado. Peça um novo na tela de login, em “Esqueci minha senha”."
              : "Para redefinir a senha, use “Esqueci minha senha” na tela de login e abra o link que chegar no seu e-mail."}
          </div>
        )}

        <div className="mt-6 text-center">
          <Link to="/auth" className="text-sm font-semibold text-[#0a5eb8] hover:text-[#084a92]">
            Voltar para o login
          </Link>
        </div>
      </div>
    </div>
  );
};

export default RedefinirSenhaPage;
