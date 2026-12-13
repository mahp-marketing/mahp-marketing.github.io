-- ============================================================
-- MAHP — Esquema v77: 🧠 MAHP Intelligence OS, fases 2 a 8 (RFC-006)
-- ============================================================
-- Pedido del PO (2026-12-13): construir todas las fases. Decisiones:
-- nivel de evidencia en lugar de "Confianza %", pestaña "🧠 Inteligencia"
-- solo para administrador y director, conocimiento entre empresas solo
-- agregado y anónimo con términos de comunidad.
--   1. company_brain       cerebro por empresa: memoria "qué funciona",
--                          Growth Score y Brand Score (los calcula código).
--   2. growth_scores       historial diario del Growth Score.
--   3. growth_plans        planes semanal, mensual y trimestral del Asesor.
--   4. growth_tasks        tareas del plan; al aceptarlas van al calendario.
--   5. growth_questions    preguntas al Asesor y sus respuestas.
--   6. brand_audits        auditoría estratégica (FODA, arquetipo, personas,
--                          pilares, plan de mejora) + Brand Score.
--   7. competitors         hasta 10 competidores de Instagram por empresa.
--   8. positioning_reports métricas reales (business_discovery) + análisis.
--   9. industry_benchmark() agregado anónimo del giro (mínimo 5 empresas que
--                          aceptaron los términos de comunidad). Solo service role.
--  10. crons: cerebro diario y plan semanal (lunes).
-- Todo lo escribe la Edge Function "inteligencia" (service role); el
-- administrador y el director de la empresa leen.
-- Ejecutar completo, de una sola vez. Es idempotente.
-- ============================================================

-- Política de lectura común: administrador y director de la empresa, o super_admin.
-- (Se repite en cada tabla porque Postgres no comparte políticas.)

-- 1. Cerebro
create table if not exists company_brain (
  company_id   bigint primary key references companies(id) on delete cascade,
  memoria      jsonb,
  growth       jsonb,
  brand        jsonb,
  computed_at  timestamptz not null default now()
);
alter table company_brain enable row level security;
drop policy if exists "company_brain_select" on company_brain;
create policy "company_brain_select" on company_brain for select to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke insert, update, delete on company_brain from anon, authenticated;

-- 2. Historial del Growth Score
create table if not exists growth_scores (
  company_id   bigint not null references companies(id) on delete cascade,
  fecha        date not null,
  score        int check (score between 0 and 100),
  componentes  jsonb not null default '[]',
  primary key (company_id, fecha)
);
alter table growth_scores enable row level security;
drop policy if exists "growth_scores_select" on growth_scores;
create policy "growth_scores_select" on growth_scores for select to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke insert, update, delete on growth_scores from anon, authenticated;

-- 3. Planes
create table if not exists growth_plans (
  id            bigint generated always as identity primary key,
  company_id    bigint not null references companies(id) on delete cascade,
  tipo          text not null check (tipo in ('semanal','mensual','trimestral')),
  status        text not null default 'generando' check (status in ('generando','lista','error')),
  desde         date not null,
  hasta         date not null,
  resumen       text check (resumen is null or char_length(resumen) <= 800),
  enfoque       text[] not null default '{}',
  origen        text not null default 'manual' check (origen in ('manual','automatico')),
  error         text check (error is null or char_length(error) <= 500),
  costo_usd     numeric(10,4),
  created_by    uuid references profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists growth_plans_empresa on growth_plans (company_id, created_at desc);
alter table growth_plans enable row level security;
drop policy if exists "growth_plans_select" on growth_plans;
create policy "growth_plans_select" on growth_plans for select to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke insert, update, delete on growth_plans from anon, authenticated;

-- 4. Tareas
create table if not exists growth_tasks (
  id            bigint generated always as identity primary key,
  plan_id       bigint not null references growth_plans(id) on delete cascade,
  company_id    bigint not null references companies(id) on delete cascade,
  orden         int not null default 0,
  titulo        text not null check (char_length(titulo) between 1 and 120),
  detalle       text check (detalle is null or char_length(detalle) <= 600),
  tipo          text not null check (tipo in ('contenido','reel','historia','campana','promocion','hashtag','audiencia','otro')),
  canal         text not null default 'instagram' check (canal in ('instagram','facebook','ambos','otro')),
  fecha         date,
  prioridad     text not null check (prioridad in ('alta','media','baja')),
  impacto       text not null check (impacto in ('alto','medio','bajo')),
  evidencia     text not null check (evidencia in ('alta','media','baja')),
  por_que       text check (por_que is null or char_length(por_que) <= 400),
  basado_en     text[] not null default '{}',
  estado        text not null default 'pendiente' check (estado in ('pendiente','aceptada','descartada','hecha')),
  actividad_id  bigint references actividades(id) on delete set null,
  decided_by    uuid references profiles(id) on delete set null,
  decided_at    timestamptz
);
create index if not exists growth_tasks_plan on growth_tasks (plan_id, orden);
create index if not exists growth_tasks_empresa on growth_tasks (company_id, estado);
alter table growth_tasks enable row level security;
drop policy if exists "growth_tasks_select" on growth_tasks;
create policy "growth_tasks_select" on growth_tasks for select to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke insert, update, delete on growth_tasks from anon, authenticated;

-- 5. Preguntas
create table if not exists growth_questions (
  id           bigint generated always as identity primary key,
  company_id   bigint not null references companies(id) on delete cascade,
  pregunta     text not null check (char_length(pregunta) between 3 and 500),
  respuesta    text not null check (char_length(respuesta) <= 5000),
  basado_en    text[] not null default '{}',
  costo_usd    numeric(10,4),
  created_by   uuid references profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists growth_questions_empresa on growth_questions (company_id, created_at desc);
alter table growth_questions enable row level security;
drop policy if exists "growth_questions_select" on growth_questions;
create policy "growth_questions_select" on growth_questions for select to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke insert, update, delete on growth_questions from anon, authenticated;

-- 6. Auditoría
create table if not exists brand_audits (
  id            bigint generated always as identity primary key,
  company_id    bigint not null references companies(id) on delete cascade,
  status        text not null default 'generando' check (status in ('generando','lista','error')),
  informe       jsonb,
  brand_score   int check (brand_score between 0 and 100),
  score_detalle jsonb,
  fuentes       jsonb not null default '[]',
  error         text check (error is null or char_length(error) <= 500),
  costo_usd     numeric(10,4),
  created_by    uuid references profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists brand_audits_empresa on brand_audits (company_id, created_at desc);
alter table brand_audits enable row level security;
drop policy if exists "brand_audits_select" on brand_audits;
create policy "brand_audits_select" on brand_audits for select to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke insert, update, delete on brand_audits from anon, authenticated;

-- 7. Competidores
create table if not exists competitors (
  id          bigint generated always as identity primary key,
  company_id  bigint not null references companies(id) on delete cascade,
  username    text not null check (username ~ '^[a-z0-9._]{1,30}$'),
  tipo        text not null check (tipo in ('directo','indirecto','aspiracional')),
  nota        text check (nota is null or char_length(nota) <= 200),
  created_by  uuid references profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (company_id, username)
);
alter table competitors enable row level security;
drop policy if exists "competitors_select" on competitors;
create policy "competitors_select" on competitors for select to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke insert, update, delete on competitors from anon, authenticated;

-- 8. Posicionamiento
create table if not exists positioning_reports (
  id          bigint generated always as identity primary key,
  company_id  bigint not null references companies(id) on delete cascade,
  status      text not null default 'generando' check (status in ('generando','lista','error')),
  metricas    jsonb,
  informe     jsonb,
  fuentes     jsonb not null default '[]',
  error       text check (error is null or char_length(error) <= 500),
  costo_usd   numeric(10,4),
  created_by  uuid references profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists positioning_reports_empresa on positioning_reports (company_id, created_at desc);
alter table positioning_reports enable row level security;
drop policy if exists "positioning_reports_select" on positioning_reports;
create policy "positioning_reports_select" on positioning_reports for select to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke insert, update, delete on positioning_reports from anon, authenticated;

-- 9. Agregado anónimo del giro (fase 8). Solo empresas que aceptaron los
-- términos vigentes (sharing_companies, v47) y solo si son 5 o más.
-- Nunca devuelve empresas, publicaciones ni textos.
create or replace function industry_benchmark(p_industry text)
returns json language sql stable security definer set search_path = public as $$
  with base as (
    select m.company_id,
           case when upper(coalesce(m.media_type,'')) in ('REELS','VIDEO') then 'Reel / video'
                when upper(coalesce(m.media_type,'')) = 'CAROUSEL_ALBUM' then 'Carrusel'
                when upper(coalesce(m.media_type,'')) = 'IMAGE' then 'Imagen'
                when m.channel = 'facebook' then 'Publicación de Facebook' else 'Otro' end as formato,
           coalesce((m.metrics->>'likes')::numeric,0) + coalesce((m.metrics->>'comments')::numeric,0)
             + coalesce((m.metrics->>'shares')::numeric,0) + coalesce((m.metrics->>'saved')::numeric,0)
             + coalesce((m.metrics->>'reactions')::numeric,0) as inter
      from meta_content_insights m
      join companies c on c.id = m.company_id
     where c.industry = p_industry and p_industry is not null and p_industry <> 'otro'
       and m.company_id in (select sharing_companies())
       and m.published_at >= now() - interval '90 days'
  ), por_empresa as (
    select company_id, percentile_cont(0.5) within group (order by inter) as med from base group by company_id
  )
  select case when (select count(*) from por_empresa) < 5 then null else json_build_object(
    'empresas', (select count(*) from por_empresa),
    'mediana', (select percentile_cont(0.5) within group (order by med) from por_empresa),
    'formatos', (select coalesce(json_agg(json_build_object('nombre', formato, 'mediana', med) order by med desc), '[]'::json) from (
        select formato, percentile_cont(0.5) within group (order by inter) as med, count(distinct company_id) as n
          from base group by formato) f where n >= 5)
  ) end;
$$;
revoke execute on function industry_benchmark(text) from public, anon, authenticated;
grant execute on function industry_benchmark(text) to service_role;

-- 10. Crons (mismo secreto que el resto: vault meta_insights_cron_secret)
select cron.unschedule('inteligencia-diario') where exists (select 1 from cron.job where jobname = 'inteligencia-diario');
select cron.schedule('inteligencia-diario', '40 12 * * *', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/inteligencia',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"diario"}'::jsonb, timeout_milliseconds := 150000); $$);
select cron.unschedule('inteligencia-semanal') where exists (select 1 from cron.job where jobname = 'inteligencia-semanal');
select cron.schedule('inteligencia-semanal', '30 13 * * 1', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/inteligencia',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"semanal"}'::jsonb, timeout_milliseconds := 150000); $$);

-- Verificación
select json_build_object(
  'tablas', (select json_agg(relname order by relname) from pg_class
             where relname in ('company_brain','growth_scores','growth_plans','growth_tasks','growth_questions','brand_audits','competitors','positioning_reports')
               and relrowsecurity),
  'benchmark', (select count(*) from pg_proc where proname = 'industry_benchmark'),
  'crons', (select json_agg(jobname order by jobname) from cron.job where jobname like 'inteligencia-%')
);
