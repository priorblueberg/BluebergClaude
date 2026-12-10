create or replace function invest.tem_financas_pessoais()
returns boolean
language sql
stable security definer
set search_path to 'invest', 'pg_catalog'
as $$
  select invest.has_role(auth.uid(), 'financas_pessoais'::invest.app_role);
$$;

revoke all on function invest.tem_financas_pessoais() from public, anon;
grant execute on function invest.tem_financas_pessoais() to authenticated;

comment on function invest.tem_financas_pessoais() is
  'Libera o modulo de Financas Pessoais (dados do projeto pessoal, lidos pela edge function patrimonio-pessoal). Papel concedido so ao Daniel em 10/12/2026.';

-- O dono das financas pessoais. Pelo e-mail na migracao, para nao gravar UID no codigo.
insert into invest.user_roles (user_id, role)
select id, 'financas_pessoais'::invest.app_role
from auth.users
where email = 'daniel.prior.soares@gmail.com'
on conflict do nothing;
