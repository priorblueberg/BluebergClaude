import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes, Navigate, Outlet, useLocation } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { AppLayout } from "@/components/AppLayout";
import {
  CarteiraVisaoGeral,
  CarteiraRendaVariavel,
  CarteiraFundos,
  CarteiraPrevidencia,
  CarteiraMoedas,
  CarteiraOutrosAtivos,
  CarteiraTesouroDireto,
  
  Movimentacoes,
  Eventos,
  Configuracoes,
  Usuario,
  Admin,
  Custodia,
  ControleCarteiras,
} from "@/pages/AppPages";
import CarteiraRendaFixa from "@/pages/CarteiraRendaFixaPage";
import CalculadoraPage from "@/pages/CalculadoraPage";
import PosicaoConsolidadaPage from "@/pages/PosicaoConsolidadaPage";
import PortfoliosPage from "@/pages/PortfoliosPage";
import PatrimonioGlobalPage from "@/pages/PatrimonioGlobalPage";
import CaixaPage from "@/pages/CaixaPage";
import ReceitasDespesasPage from "@/pages/ReceitasDespesasPage";
import NotFound from "./pages/NotFound";
import LandingPage from "./pages/LandingPage";
import { RecursoRendaFixa, RecursoFundos, RecursoAcoes, RecursoMoedas, RecursoAnalise, RecursoMetodologia } from "./pages/RecursosPages";
import AuthPage from "./pages/AuthPage";
import RedefinirSenhaPage from "./pages/RedefinirSenhaPage";
import { veioDoLinkDeRecuperacao } from "./lib/recuperacaoDeSenha";
import CadastroPage from "./pages/CadastroPage";
import OnboardingPage from "./pages/OnboardingPage";
import PlanosPage from "./pages/PlanosPage";
import CheckoutPage from "./pages/CheckoutPage";
import GenerateDocxPage from "./pages/GenerateDocxPage";

const queryClient = new QueryClient();

const ProtectedRoute = () => {
  const { user, loading, hasProfile } = useAuth();

  if (loading)
    return (
      <div className="flex min-h-screen items-center justify-center text-muted-foreground">
        Carregando...
      </div>
    );
  if (!user) return <Navigate to="/auth" replace />;
  if (hasProfile === null)
    return (
      <div className="flex min-h-screen items-center justify-center text-muted-foreground">
        Carregando...
      </div>
    );
  if (!hasProfile) return <Navigate to="/onboarding" replace />;
  return <Outlet />;
};

/**
 * Rotas restritas a admin. O menu ja esconde os links (adminOnly no
 * AppSidebar), mas esconder nao e proteger: sem isto, qualquer usuario logado
 * abria /admin ou /custodia digitando a URL.
 */
const AdminRoute = () => {
  const { isAdmin } = useAuth();

  if (isAdmin === null)
    return (
      <div className="flex min-h-screen items-center justify-center text-muted-foreground">
        Carregando...
      </div>
    );
  if (!isAdmin) return <Navigate to="/carteira" replace />;
  return <Outlet />;
};

/**
 * Financas Pessoais: papel proprio (invest.tem_financas_pessoais), que so a conta do Daniel tem.
 * Nao e admin de proposito: ser admin do sistema nao abre as financas pessoais de ninguem.
 * A rota barra a tela; a edge function patrimonio-pessoal barra o dado, com o mesmo papel.
 */
const FinancasPessoaisRoute = () => {
  const { temFinancasPessoais } = useAuth();

  if (temFinancasPessoais === null)
    return (
      <div className="flex min-h-screen items-center justify-center text-muted-foreground">
        Carregando...
      </div>
    );
  if (!temFinancasPessoais) return <Navigate to="/carteira" replace />;
  return <Outlet />;
};

/**
 * Se o Supabase nao reconhecer o endereco de retorno do e-mail de recuperacao, ele manda para a
 * raiz do site (Site URL). Aqui o usuario e levado para a pagina de redefinicao de qualquer jeito.
 */
const LevaParaRedefinicao = () => {
  const { pathname } = useLocation();
  if (veioDoLinkDeRecuperacao && pathname !== "/redefinir-senha")
    return <Navigate to="/redefinir-senha" replace />;
  return null;
};

const OnboardingRoute = () => {
  const { user, loading, hasProfile } = useAuth();
  if (loading || hasProfile === null)
    return (
      <div className="flex min-h-screen items-center justify-center text-muted-foreground">
        Carregando...
      </div>
    );
  if (!user) return <Navigate to="/auth" replace />;
  if (hasProfile) return <Navigate to="/carteira" replace />;
  return <OnboardingPage />;
};

const App = () => (
  <AuthProvider>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <LevaParaRedefinicao />
          <Routes>
            {/* Public routes. A raiz e a pagina comercial, o login fica em /auth e a abertura
                de conta em /cadastro (fechada e reaberta em 25/11/2026). */}
            <Route path="/" element={<LandingPage />} />
            <Route path="/auth" element={<AuthPage />} />
            {/* Destino do link de "Esqueci minha senha" (10/12/2026). */}
            <Route path="/redefinir-senha" element={<RedefinirSenhaPage />} />
            {/* Paginas de recursos do institucional (25/11/2026). */}
            <Route path="/recursos/renda-fixa" element={<RecursoRendaFixa />} />
            <Route path="/recursos/fundos" element={<RecursoFundos />} />
            <Route path="/recursos/acoes" element={<RecursoAcoes />} />
            <Route path="/recursos/moedas" element={<RecursoMoedas />} />
            {/* Endereco antigo, publicado em 25/11/2026 antes da separacao. */}
            <Route path="/recursos/acoes-e-moedas" element={<Navigate to="/recursos/acoes" replace />} />
            <Route path="/recursos/analise" element={<RecursoAnalise />} />
            <Route path="/recursos/metodologia" element={<RecursoMetodologia />} />
            <Route path="/cadastro" element={<CadastroPage />} />
            <Route path="/onboarding" element={<OnboardingRoute />} />
            
            <Route path="/planos" element={<PlanosPage />} />
            <Route path="/checkout" element={<CheckoutPage />} />
            <Route path="/gerar-docx" element={<GenerateDocxPage />} />

            {/* Protected routes */}
            <Route element={<ProtectedRoute />}>
              <Route element={<AppLayout />}>
                <Route path="/welcome" element={<Navigate to="/carteira" replace />} />
                <Route path="/portfolios" element={<PortfoliosPage />} />
                {/* /carteira e a lamina de Investimentos (Total). Antes ela caia
                    direto na carteira de Renda Fixa por ser a unica categoria. */}
                <Route path="/carteira" element={<CarteiraVisaoGeral />} />
                <Route path="/carteira/renda-fixa" element={<CarteiraRendaFixa />} />
                <Route path="/carteira/renda-variavel" element={<CarteiraRendaVariavel />} />
                <Route path="/carteira/fundos" element={<CarteiraFundos />} />
                <Route path="/carteira/moedas" element={<CarteiraMoedas />} />
                <Route path="/carteira/outros-ativos" element={<CarteiraOutrosAtivos />} />
                <Route path="/carteira/previdencia" element={<CarteiraPrevidencia />} />
                <Route path="/carteira/tesouro-direto" element={<CarteiraTesouroDireto />} />
                <Route path="/posicao-consolidada" element={<PosicaoConsolidadaPage />} />
                <Route path="/movimentacoes" element={<Movimentacoes />} />
                <Route path="/eventos" element={<Eventos />} />
                <Route path="/configuracoes" element={<Configuracoes />} />
                <Route path="/usuario" element={<Usuario />} />

                {/* Financas Pessoais: so a conta do Daniel (10/12/2026). O modulo saiu do ar para
                    todos em 25/11/2026 e voltou so para ele, pelo papel financas_pessoais. */}
                <Route element={<FinancasPessoaisRoute />}>
                  <Route path="/patrimonio-global" element={<PatrimonioGlobalPage />} />
                  <Route path="/caixa" element={<CaixaPage />} />
                  <Route path="/receitas-e-despesas" element={<ReceitasDespesasPage />} />
                </Route>

                {/* Somente admin */}
                <Route element={<AdminRoute />}>
                  {/* Gerenciais: fora do menu (standby), mas a URL segue valendo para admin. */}
                  <Route path="/custodia" element={<Custodia />} />
                  <Route path="/controle-carteiras" element={<ControleCarteiras />} />
                  <Route path="/admin" element={<Admin />} />
                  <Route path="/calculadora" element={<CalculadoraPage />} />
                </Route>
              </Route>
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  </AuthProvider>
);

export default App;
