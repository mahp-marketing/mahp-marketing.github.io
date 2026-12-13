-- ============================================================
-- MAHP — Esquema v73: ✨ Analizar marca (RFC-006 fase 1)
-- ============================================================
-- Pedido del PO (2026-12-13, "MAHP Intelligence OS"): autocompletar el
-- manual de marca con el sitio web, Instagram, Facebook, la búsqueda web
-- y el historial de MAHP. La IA PROPONE; la empresa revisa campo por
-- campo y guarda con el botón de siempre (brand_profiles, RLS v65).
--   1. brand_profiles: sitio web, personalidad, valores, keywords y
--      diferenciadores.
--   2. brand_analyses: cada análisis pedido (generando → lista | error).
--      Solo la Edge Function "inteligencia" escribe (service role); la
--      empresa la lee.
--   3. ai_usage.use_case 'inteligencia' (presupuesto de IA de la empresa).
-- Ejecutar completo, de una sola vez. Es idempotente.
-- ============================================================

-- 1. Campos nuevos del manual de marca
alter table brand_profiles add column if not exists website         text check (website is null or (char_length(website) <= 300 and website ~* '^https?://'));
alter table brand_profiles add column if not exists personality     text check (personality is null or char_length(personality) <= 800);
alter table brand_profiles add column if not exists brand_values    text[] not null default '{}' check (cardinality(brand_values) <= 10);
alter table brand_profiles add column if not exists keywords        text[] not null default '{}' check (cardinality(keywords) <= 20);
alter table brand_profiles add column if not exists differentiators text[] not null default '{}' check (cardinality(differentiators) <= 8);

-- 2. Análisis de marca
create table if not exists brand_analyses (
  id          bigint generated always as identity primary key,
  company_id  bigint not null references companies(id) on delete cascade,
  status      text not null default 'generando' check (status in ('generando','lista','error')),
  propuesta   jsonb,                                  -- {campo: {valor, fuente, por_que}}
  fuentes     jsonb not null default '[]',            -- [{url, title}] verificadas por la búsqueda web
  insumos     jsonb not null default '{}',            -- qué se pudo leer: {web, instagram, facebook, publicaciones, conocimiento, logo}
  error       text check (error is null or char_length(error) <= 500),
  costo_usd   numeric(10,4),
  created_by  uuid references profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists brand_analyses_empresa on brand_analyses (company_id, created_at desc);
alter table brand_analyses enable row level security;
drop policy if exists "brand_analyses_select" on brand_analyses;
create policy "brand_analyses_select" on brand_analyses for select to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke insert, update, delete on brand_analyses from anon, authenticated;

-- 3. Presupuesto de IA
alter table ai_usage drop constraint if exists ai_usage_use_case_check;
alter table ai_usage add constraint ai_usage_use_case_check
  check (use_case in ('social_respuesta','playground','calendario','aprendizaje','campanas','contenido','inspiracion','predictivo',
                      'contenido_ia','oportunidades','video_animado','inteligencia'));

-- Verificación
select json_build_object(
  'columnas', (select json_agg(column_name order by column_name) from information_schema.columns
               where table_name = 'brand_profiles' and column_name in ('website','personality','brand_values','keywords','differentiators')),
  'tabla', (select relrowsecurity from pg_class where relname = 'brand_analyses'),
  'use_case', (select pg_get_constraintdef(oid) from pg_constraint where conname = 'ai_usage_use_case_check')
);
