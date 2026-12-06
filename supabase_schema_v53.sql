-- ============================================================
-- MAHP — Esquema v53: 🎯 Medición del Contenido Predictivo y
--                     base del Predictive Calendar
-- ============================================================
-- Diseño: docs/RFC-001-PREDICTIVE-CALENDAR.md §16 (decisiones C1–C8
-- aprobadas por el PO el 2026-12-05; C8 = medición primero).
--   1. predictive_runs: kind ('diario' | 'calendario'), horizonte y
--      periodo, paso y avance del worker, estado 'en_cola'. La corrida
--      diaria sigue siendo una por empresa y día (índice parcial).
--   2. predictive_ideas: fecha, hora, objetivo, recursos e intervalo del
--      score; rank admite hasta 62 (calendario de un mes + alternativas).
--   3. actividades.predictive_idea_id (trazabilidad; se rellena para las
--      ideas que ya se mandaron al calendario).
--   4. predictive_outcomes: predicción congelada, resultado crudo,
--      similitud, candidatas sugeridas y estado del seguimiento.
--   5. predictive_settings: ajustes del calendario (los usa la fase B).
--   6. get_predictive_accuracy(): precisión real y estimada (RLS).
--   7. pg_cron: evaluar 10:30 UTC (emparejar y medir), ajustar 11:00 UTC
--      (validación retroactiva).
-- Todo es aditivo. Solo la Edge Function "predictivo" escribe en las
-- tablas predictivas, salvo predictive_settings (admin/director).
-- Requiere v52.
-- ============================================================

-- 1. Corridas: diario o calendario
alter table predictive_runs add column if not exists kind text not null default 'diario' check (kind in ('diario','calendario'));
alter table predictive_runs add column if not exists horizon_days int check (horizon_days is null or horizon_days in (7, 15, 30));
alter table predictive_runs add column if not exists period_start date;
alter table predictive_runs add column if not exists period_end date;
alter table predictive_runs add column if not exists step text;
alter table predictive_runs add column if not exists progress jsonb not null default '{}';
alter table predictive_runs drop constraint if exists predictive_runs_status_check;
alter table predictive_runs add constraint predictive_runs_status_check check (status in ('en_cola','generando','lista','fallida'));
alter table predictive_runs drop constraint if exists predictive_runs_company_id_run_date_key;
create unique index if not exists predictive_runs_diario_unico on predictive_runs (company_id, run_date) where kind = 'diario';
create index if not exists predictive_runs_cola on predictive_runs (status, created_at) where status = 'en_cola';

-- 2. Ideas con fecha, hora y objetivo
alter table predictive_ideas add column if not exists fecha date;
alter table predictive_ideas add column if not exists hora time;
alter table predictive_ideas add column if not exists objetivo text check (objetivo is null or objetivo in
  ('alcance','engagement','comentarios','compartidos','mensajes','conversion','crecimiento','comunidad'));
alter table predictive_ideas add column if not exists recursos text[];
alter table predictive_ideas add column if not exists score_intervalo int[] check (score_intervalo is null or array_length(score_intervalo, 1) = 2);
alter table predictive_ideas drop constraint if exists predictive_ideas_rank_check;
alter table predictive_ideas add constraint predictive_ideas_rank_check check (rank between 1 and 62);
create index if not exists predictive_ideas_seguimiento on predictive_ideas (company_id, status) where activity_id is not null;

-- 3. Actividad ← idea
alter table actividades add column if not exists predictive_idea_id bigint references predictive_ideas(id) on delete set null;
update actividades a set predictive_idea_id = i.id
  from predictive_ideas i
 where i.activity_id = a.id and a.predictive_idea_id is null;

-- 4. Resultados
alter table predictive_outcomes add column if not exists predicted_score int;
alter table predictive_outcomes add column if not exists predicted_probs jsonb not null default '{}';
alter table predictive_outcomes add column if not exists actual jsonb not null default '{}';
alter table predictive_outcomes add column if not exists published_at timestamptz;
alter table predictive_outcomes add column if not exists similitud numeric(4,2);
alter table predictive_outcomes add column if not exists candidatos jsonb not null default '[]';
alter table predictive_outcomes add column if not exists estado text not null default 'pendiente' check (estado in
  ('pendiente','sugerido','sin_coincidencia','no_publicada','confirmado','medido_48h','medido_7d'));
alter table predictive_outcomes add column if not exists updated_at timestamptz not null default now();
create unique index if not exists predictive_outcomes_media_unico on predictive_outcomes (company_id, channel, media_id) where media_id is not null;
create index if not exists predictive_outcomes_estado on predictive_outcomes (company_id, estado);

-- 5. Ajustes del calendario (fase B)
create table if not exists predictive_settings (
  company_id        bigint primary key references companies(id) on delete cascade,
  auto_semanal      boolean not null default false,
  piezas_por_dia    int not null default 1 check (piezas_por_dia between 1 and 2),
  objetivos         jsonb not null default '{}',
  horizonte_default int not null default 7 check (horizonte_default in (7, 15, 30)),
  updated_by        uuid references profiles(id) on delete set null default auth.uid(),
  updated_at        timestamptz not null default now()
);
alter table predictive_settings enable row level security;
drop policy if exists "predictive_settings_select" on predictive_settings;
create policy "predictive_settings_select" on predictive_settings for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
drop policy if exists "predictive_settings_write" on predictive_settings;
create policy "predictive_settings_write" on predictive_settings for all to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')))
  with check (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke all on predictive_settings from anon;

-- 6. Precisión (security invoker: RLS decide qué filas se ven)
create or replace function get_predictive_accuracy(p_company_id bigint, p_days int default 30)
returns jsonb language sql stable security invoker set search_path = public as $$
  with o as (
    select * from predictive_outcomes
     where company_id = p_company_id and estado = 'medido_7d'
       and evaluated_at >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 365)))
  ), h as (
    select m.key as metrica, (m.value->>'p')::numeric as p, (m.value->>'supero')::boolean as supero, (m.value->>'brier')::numeric as brier
      from o, jsonb_each(o.hits) m
  )
  select jsonb_build_object(
    'n', (select count(*) from o),
    'precision', (select round(avg(precision_pct)) from o),
    'semanas', coalesce((select jsonb_agg(jsonb_build_object('semana', s, 'n', n, 'precision', p) order by s)
                           from (select date_trunc('week', evaluated_at)::date s, count(*) n, round(avg(precision_pct)) p from o group by 1) x), '[]'),
    'brier', coalesce((select jsonb_object_agg(metrica, jsonb_build_object('n', n, 'valor', v))
                         from (select metrica, count(*) n, round(avg(brier), 3) v from h group by metrica) x), '{}'),
    'direccional', (select jsonb_build_object('n', count(*), 'pct', round(100.0 * avg(case when supero then 1 else 0 end)))
                      from h where p >= 60),
    'pendientes', (select count(*) from predictive_outcomes where company_id = p_company_id and estado in ('sugerido','sin_coincidencia')),
    'en_seguimiento', (select count(*) from predictive_outcomes where company_id = p_company_id and estado in ('pendiente','confirmado','medido_48h')),
    'retroactivo', (select jsonb_build_object('version', version, 'creado', created_at) || metrics
                      from predictive_model_params where company_id = p_company_id order by version desc limit 1)
  );
$$;
revoke all on function get_predictive_accuracy(bigint, int) from public, anon;
grant execute on function get_predictive_accuracy(bigint, int) to authenticated;

-- 7. Trabajos programados
select cron.unschedule(j) from unnest(array['predictivo-evaluar','predictivo-ajustar']) j
 where exists (select 1 from cron.job where jobname = j);
-- Después de meta-insights (09:15 UTC): emparejar y medir.
select cron.schedule('predictivo-evaluar', '30 10 * * *', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/predictivo',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"evaluar"}'::jsonb, timeout_milliseconds := 150000); $$);
-- Validación retroactiva y versión del modelo.
select cron.schedule('predictivo-ajustar', '0 11 * * *', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/predictivo',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"ajustar"}'::jsonb, timeout_milliseconds := 150000); $$);

select json_build_object(
  'runs_kind', (select count(*) from information_schema.columns where table_name = 'predictive_runs' and column_name = 'kind'),
  'actividades_vinculadas', (select count(*) from actividades where predictive_idea_id is not null),
  'settings_rls', (select relrowsecurity from pg_class where relname = 'predictive_settings'),
  'accuracy_fn', (select pg_get_function_identity_arguments(oid) from pg_proc where proname = 'get_predictive_accuracy'),
  'cron', (select json_agg(jobname order by jobname) from cron.job where jobname like 'predictivo%')
);
