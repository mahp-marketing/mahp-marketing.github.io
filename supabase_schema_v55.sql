-- ============================================================
-- MAHP — Esquema v55: #️⃣ Descubrimiento inteligente de hashtags (RFC-003)
-- ============================================================
-- Diseño: docs/RFC-003-HASHTAGS.md.
--   1. hashtag_metrics: medición pública de cada hashtag (búsqueda oficial
--      de Instagram: top_media + recent_media), compartida entre empresas
--      porque es un dato del hashtag, no de la empresa. Vigencia 7 días.
--   2. hashtag_queries: qué hashtags consultó cada cuenta de Instagram,
--      para no pasar el límite de Meta (30 distintos en 7 días). Solo
--      service role.
--   3. hashtag_recommendations: el panel "Hashtags recomendados" de cada
--      empresa (score, componentes, evidencia). Escribe solo la función.
--   4. hashtag_runs: bitácora de cada cálculo (cupo, costo, error).
--   5. pg_cron: recálculo los lunes desde las 13:00 UTC (7:00 am del centro),
--      cada hora hasta las 18:00 para las empresas que no alcanzaron.
-- Requiere v49 (tendencias) y v28 (IA).
-- ============================================================

-- 1. Medición pública por hashtag
create table if not exists hashtag_metrics (
  tag                   text primary key check (tag ~ '^[a-z0-9_ñ]{2,50}$'),
  top_n                 int not null default 0,
  mediana_interacciones numeric,
  p75_interacciones     numeric,
  recientes_7d          int not null default 0,
  nuevas_24h            int not null default 0,
  reels_pct             int,
  error                 text,
  measured_at           timestamptz not null default now()
);
alter table hashtag_metrics enable row level security;
drop policy if exists "hashtag_metrics_select" on hashtag_metrics;
create policy "hashtag_metrics_select" on hashtag_metrics for select to authenticated using (true);
revoke all on hashtag_metrics from anon;

-- 2. Consultas por cuenta (cuota de Meta)
create table if not exists hashtag_queries (
  id          bigint generated always as identity primary key,
  ig_user_id  text not null,
  tag         text not null,
  queried_at  timestamptz not null default now()
);
create index if not exists hashtag_queries_cuenta on hashtag_queries (ig_user_id, queried_at desc);
alter table hashtag_queries enable row level security;   -- sin políticas: solo service role
revoke all on hashtag_queries from anon, authenticated;

-- 3. Recomendaciones por empresa
create table if not exists hashtag_recommendations (
  company_id   bigint not null references companies(id) on delete cascade,
  tag          text not null,
  capa         int not null check (capa between 1 and 3),
  motivo       text,
  relevancia   int not null check (relevancia between 0 and 100),
  popularidad  int check (popularidad between 0 and 100),
  tendencia    int check (tendencia between 0 and 100),
  geo          int not null check (geo between 0 and 100),
  aprendizaje  int not null default 0 check (aprendizaje between -10 and 10),
  score        int not null check (score between 0 and 100),
  categoria    text not null,
  medido       boolean not null default false,
  evidencia    jsonb not null default '{}',
  computed_at  timestamptz not null default now(),
  primary key (company_id, tag)
);
alter table hashtag_recommendations enable row level security;
drop policy if exists "hashtag_recommendations_select" on hashtag_recommendations;
create policy "hashtag_recommendations_select" on hashtag_recommendations for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
revoke all on hashtag_recommendations from anon;

-- 4. Bitácora de cálculos
create table if not exists hashtag_runs (
  id            bigint generated always as identity primary key,
  company_id    bigint not null references companies(id) on delete cascade,
  trigger       text not null check (trigger in ('manual', 'cron')),
  industry      text,
  city          text,
  state         text,
  propuestas    int not null default 0,
  medidos       int not null default 0,
  usados_semana int,
  cost_usd      numeric,
  aviso         text,                -- p. ej. pendiente de aprobación de Meta (no es falla)
  error         text,
  created_by    uuid references profiles(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists hashtag_runs_empresa on hashtag_runs (company_id, created_at desc);
alter table hashtag_runs enable row level security;
drop policy if exists "hashtag_runs_select" on hashtag_runs;
create policy "hashtag_runs_select" on hashtag_runs for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
revoke all on hashtag_runs from anon;

-- 5. Recálculo semanal
select cron.unschedule('hashtags-semanal') where exists (select 1 from cron.job where jobname = 'hashtags-semanal');
select cron.schedule('hashtags-semanal', '0 13-18 * * 1', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/hashtags',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"semanal"}'::jsonb, timeout_milliseconds := 150000); $$);

select json_build_object(
  'tablas', (select json_agg(table_name order by table_name) from information_schema.tables
             where table_schema = 'public' and table_name like 'hashtag_%'),
  'cron', (select json_agg(jobname) from cron.job where jobname = 'hashtags-semanal')
);
