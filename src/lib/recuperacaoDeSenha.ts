/**
 * O que o link de "Esqueci minha senha" trouxe na URL, lido UMA vez, no carregamento do app.
 *
 * Por que ler aqui e nao na pagina: o cliente do Supabase consome o fragmento (#access_token=...
 * &type=recovery) logo ao iniciar e limpa a URL. Quando a pagina de redefinicao monta, o sinal
 * ja sumiu. Este modulo e importado no topo do main.tsx e roda antes disso (a limpeza do cliente
 * e assincrona; esta leitura e sincrona, no mesmo instante em que o bundle carrega).
 *
 * Serve tambem para o caso de o Supabase nao reconhecer o endereco de retorno e mandar o usuario
 * para a raiz do site: o App ve `veioDoLinkDeRecuperacao` e leva para /redefinir-senha.
 */
const fragmento = new URLSearchParams(window.location.hash.replace(/^#/, ""));

/** O link do e-mail foi aberto e trouxe uma sessao de recuperacao. */
export const veioDoLinkDeRecuperacao = fragmento.get("type") === "recovery";

/**
 * O link do e-mail foi aberto, mas o Supabase recusou (expirado, ja usado). Vem como
 * #error=access_denied&error_code=otp_expired&error_description=...
 */
export const erroDoLinkDeRecuperacao: string | null =
  fragmento.get("error_code") ?? fragmento.get("error");

/** Comprimento minimo de senha, o mesmo do cadastro e do Supabase Auth. */
export const SENHA_MINIMA = 6;
