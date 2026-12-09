-- ============================================================
-- MAHP — Esquema v61: investigación de mercado para Campañas con IA
-- ============================================================
-- Pedido del PO (2026-12-09): las campañas se generan a partir de una
-- investigación de mercado (prompt del PO, adaptado al giro y la ciudad).
-- Decisiones: 1a el informe completo se muestra; 2a (ajustada por el PO)
-- no vence y se puede renovar una vez cada 30 días; 3a búsqueda web con
-- fuentes obligatorias (lo que no tiene fuente se marca "estimación").
--   campaign_research: una fila por investigación; la Edge Function
--   campanas-ia la llena por pasos (8 secciones + resumen) en segundo plano.
--   El navegador solo lee (company_admin de la empresa o super_admin).
-- (v60 fue solo código: Campañas con IA, sin cambios de esquema.)
-- ============================================================

create table if not exists campaign_research (
  id            bigint generated always as identity primary key,
  company_id    bigint not null references companies(id) on delete cascade,
  status        text not null default 'generando' check (status in ('generando','lista','error')),
  paso          int not null default 0,              -- pasos terminados
  total         int not null default 9,
  trabajando    int,                                 -- paso en curso (evita duplicados)
  secciones     jsonb not null default '[]',         -- [{n, titulo, markdown, fuentes[], quitadas}]
  resumen       jsonb,                               -- campañas del ranking para las sugerencias
  giro          text,
  ciudad        text,
  error         text,
  cost_usd      numeric not null default 0,
  created_by    uuid references profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  completed_at  timestamptz
);
create index if not exists campaign_research_empresa on campaign_research (company_id, created_at desc);

alter table campaign_research enable row level security;
drop policy if exists "campaign_research_select" on campaign_research;
create policy "campaign_research_select" on campaign_research for select to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() = 'company_admin'));
-- Sin políticas de escritura: solo la función (service role) escribe.
revoke all on campaign_research from anon;
revoke insert, update, delete on campaign_research from authenticated;

select json_build_object(
  'tabla', (select count(*) from information_schema.tables where table_name = 'campaign_research'),
  'rls', (select relrowsecurity from pg_class where relname = 'campaign_research'),
  'politicas', (select count(*) from pg_policies where tablename = 'campaign_research')
);
