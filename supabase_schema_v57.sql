-- ============================================================
-- MAHP — Esquema v57: motor inteligente de descubrimiento de hashtags
-- ============================================================
-- Diseño: docs/RFC-003-HASHTAGS.md §7 (decisiones del PO 2026-12-08:
-- clasificación 95/80/65/50; giros nuevos Bar y Hotel).
--   1. companies.industry admite 'bar' y 'hotel'.
--   2. hashtag_metrics.coocurrentes: otros hashtags que acompañan a las
--      publicaciones destacadas, con sus interacciones (contenido viral).
--   3. hashtag_metrics_history: una foto por hashtag y semana, para el
--      crecimiento semana a semana y el grupo "Emergentes".
--   4. hashtag_industry_performance: aprendizaje por industria (industria,
--      hashtag, rendimiento). Solo hashtags usados por ≥ 3 empresas que
--      aceptaron compartir; nunca guarda cuáles. Solo service role.
--   5. hashtag_recommendations: grupo (6), compatibilidad, crecimiento y
--      nivel de tendencia; la columna capa deja de ser obligatoria.
-- Requiere v55.
-- ============================================================

-- 1. Giros nuevos
alter table companies drop constraint if exists companies_industry_check;
alter table companies add constraint companies_industry_check
  check (industry in ('restaurante','cafeteria','retail','belleza','servicios','salud','educacion','inmobiliaria','automotriz','bar','hotel','otro'));

-- 2. Co-ocurrencias en las destacadas
alter table hashtag_metrics add column if not exists coocurrentes jsonb not null default '[]';

-- 3. Historial semanal
create table if not exists hashtag_metrics_history (
  tag                   text not null,
  semana                date not null,              -- lunes de la semana (hora del centro de México)
  top_n                 int not null default 0,
  mediana_interacciones numeric,
  recientes_7d          int not null default 0,
  nuevas_24h            int not null default 0,
  measured_at           timestamptz not null default now(),
  primary key (tag, semana)
);
alter table hashtag_metrics_history enable row level security;
drop policy if exists "hashtag_metrics_history_select" on hashtag_metrics_history;
create policy "hashtag_metrics_history_select" on hashtag_metrics_history for select to authenticated using (true);
revoke all on hashtag_metrics_history from anon;

-- 4. Aprendizaje por industria
create table if not exists hashtag_industry_performance (
  industry       text not null,
  tag            text not null,
  empresas       int not null check (empresas >= 3),
  publicaciones  int not null,
  indice         int not null check (indice between 0 and 100),
  updated_at     timestamptz not null default now(),
  primary key (industry, tag)
);
alter table hashtag_industry_performance enable row level security;   -- sin políticas: solo service role
revoke all on hashtag_industry_performance from anon, authenticated;

-- 5. Recomendaciones por grupo
alter table hashtag_recommendations alter column capa drop not null;
alter table hashtag_recommendations add column if not exists grupo text
  check (grupo in ('industria','complementarios','tendencias','estacionales','geograficos','emergentes'));
alter table hashtag_recommendations add column if not exists compatibilidad int check (compatibilidad between 0 and 100);
alter table hashtag_recommendations add column if not exists crecimiento int;
alter table hashtag_recommendations add column if not exists nivel_tendencia text;
alter table hashtag_recommendations add column if not exists viral_n int not null default 0;

select json_build_object(
  'industria', (select pg_get_constraintdef(oid) like '%hotel%' from pg_constraint where conname = 'companies_industry_check'),
  'tablas', (select json_agg(table_name order by table_name) from information_schema.tables
             where table_schema = 'public' and table_name like 'hashtag_%'),
  'columnas', (select json_agg(column_name order by column_name) from information_schema.columns
               where table_name = 'hashtag_recommendations' and column_name in ('grupo','compatibilidad','crecimiento','nivel_tendencia','viral_n'))
);
