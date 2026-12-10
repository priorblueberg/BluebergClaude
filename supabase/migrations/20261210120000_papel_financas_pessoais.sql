-- Papel que libera o modulo de Financas Pessoais (Caixa, Receitas e Despesas, Patrimonio Global).
-- Separado de 'admin' de proposito (Daniel, 10/12/2026: "somente para este usuario"): ser admin nao
-- da acesso as financas pessoais de ninguem.
alter type invest.app_role add value if not exists 'financas_pessoais';
