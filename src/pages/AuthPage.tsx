import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

/**
 * Tela de login (rota "/auth"). A raiz e a pagina comercial; quem nao tem conta segue para
 * /cadastro. Fundo branco e so o box de credenciais.
 */
const AuthPage = () => {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  // "Esqueci minha senha": a mesma caixa troca para o pedido do link por e-mail.
  const [esqueci, setEsqueci] = useState(false);
  const [linkEnviado, setLinkEnviado] = useState(false);

  const handleEsqueci = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/redefinir-senha`,
    });
    setLoading(false);
    if (error) {
      if (error.status === 429 || error.message?.toLowerCase().includes("rate limit")) {
        toast.error("Muitos pedidos seguidos. Aguarde alguns minutos e tente de novo.");
      } else {
        toast.error(error.message);
      }
      return;
    }
    // Mesma resposta exista ou nao a conta: a tela nao confirma quem e cliente.
    setLinkEnviado(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    // Sem a checagem previa em `profiles`: ela barrava a conta nova que confirmou o e-mail mas
    // ainda nao fez o onboarding. Quem entra sem perfil e levado ao onboarding pela ProtectedRoute.
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      if (error.message?.toLowerCase().includes("invalid login credentials")) {
        toast.error("E-mail ou senha incorretos. Verifique seus dados e tente novamente.");
      } else if (error.message?.toLowerCase().includes("email not confirmed")) {
        toast.error("E-mail ainda não confirmado. Verifique sua caixa de entrada.");
      } else {
        toast.error(error.message);
      }
    } else {
      toast.success("Login realizado com sucesso!");
      navigate("/carteira");
    }
    setLoading(false);
  };

  // Sempre mostra o formulario, mesmo com sessao guardada no navegador (Daniel, 25/11/2026):
  // o botao Login da pagina comercial nao pode entrar direto na conta.

  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-6 py-12">
      <div className="w-full max-w-sm">
        {esqueci ? (
          <>
            <div className="mb-8">
              <h1 className="text-2xl font-bold text-[#0a2540]">Esqueci minha senha</h1>
              <p className="mt-2 text-[#4a6580]">
                Informe o e-mail da conta. Enviaremos um link para você criar uma nova senha.
              </p>
            </div>
            {linkEnviado ? (
              <div className="rounded-xl border border-[#d1dbe6] bg-[#f7f9fc] p-5 text-sm text-[#4a6580]">
                Se houver uma conta para <span className="font-semibold text-[#0a2540]">{email}</span>,
                o link chega em instantes. Confira também a caixa de spam. O link vale por pouco tempo
                e só pode ser usado uma vez.
              </div>
            ) : (
              <form onSubmit={handleEsqueci} className="space-y-5">
                <div className="space-y-2">
                  <Label className="text-sm font-medium text-[#0a2540]">Email</Label>
                  <Input
                    type="email"
                    placeholder="seu@email.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoFocus
                    className="h-12 rounded-xl border-[#d1dbe6] bg-[#f7f9fc] text-[#0a2540] placeholder:text-[#8da4bf] focus:border-[#0a5eb8] focus:ring-[#0a5eb8]"
                  />
                </div>
                <Button
                  type="submit"
                  className="h-12 w-full rounded-xl bg-[#0a5eb8] text-base font-semibold text-white hover:bg-[#084a92] shadow-lg shadow-[#0a5eb8]/20"
                  disabled={loading}
                >
                  {loading ? "Enviando..." : "Enviar link"}
                </Button>
              </form>
            )}
            <div className="mt-6 text-center">
              <button
                type="button"
                onClick={() => { setEsqueci(false); setLinkEnviado(false); }}
                className="text-sm font-semibold text-[#0a5eb8] hover:text-[#084a92]"
              >
                Voltar para o login
              </button>
            </div>
          </>
        ) : (
        <>
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-[#0a2540]">Bem-vindo de volta</h1>
          <p className="mt-2 text-[#4a6580]">
            Entre com suas credenciais para acessar a plataforma.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <Label className="text-sm font-medium text-[#0a2540]">Email</Label>
            <Input
              type="email"
              placeholder="seu@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoFocus
              className="h-12 rounded-xl border-[#d1dbe6] bg-[#f7f9fc] text-[#0a2540] placeholder:text-[#8da4bf] focus:border-[#0a5eb8] focus:ring-[#0a5eb8]"
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-sm font-medium text-[#0a2540]">Senha</Label>
              <button
                type="button"
                onClick={() => setEsqueci(true)}
                className="text-xs font-medium text-[#0a5eb8] hover:text-[#084a92]"
              >
                Esqueci minha senha
              </button>
            </div>
            <Input
              type="password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
              className="h-12 rounded-xl border-[#d1dbe6] bg-[#f7f9fc] text-[#0a2540] placeholder:text-[#8da4bf] focus:border-[#0a5eb8] focus:ring-[#0a5eb8]"
            />
          </div>
          <Button
            type="submit"
            className="h-12 w-full rounded-xl bg-[#0a5eb8] text-base font-semibold text-white hover:bg-[#084a92] shadow-lg shadow-[#0a5eb8]/20"
            disabled={loading}
          >
            {loading ? "Carregando..." : "Entrar"}
          </Button>
        </form>

        <div className="mt-6 text-center">
          <Link to="/cadastro" className="text-sm text-[#4a6580] hover:text-[#0a5eb8] transition-colors">
            Não tem conta? <span className="font-semibold text-[#0a5eb8]">Cadastre-se</span>
          </Link>
        </div>
        </>
        )}
      </div>
    </div>
  );
};

export default AuthPage;
