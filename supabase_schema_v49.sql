-- ============================================================
-- MAHP — Esquema v49: Inspiración fase 3 — Tendencias externas
-- ============================================================
-- Fuentes aprobadas por el PO (2026-12-01): YouTube Shorts (YouTube
-- Data API, clave YOUTUBE_API_KEY) y cuentas públicas de Instagram que
-- cada empresa elija como referencia (Business Discovery de Meta, con
-- la conexión de Instagram de la empresa). TikTok y Google Trends no
-- tienen API oficial: no se incluyen.
--
-- Qué agrega:
--   1. trend_sources: qué sigue cada empresa — búsquedas de YouTube
--      ("café de especialidad") y cuentas de Instagram (@usuario). Leen
--      los miembros; agregan y quitan admin y director.
--   2. external_trends: caché de lo encontrado (contenido PÚBLICO de
--      otras plataformas): título o texto, miniatura, enlace, cifras
--      públicas, crecimiento (visualizaciones o interacciones por día),
--      engagement y el análisis de la IA (por qué funciona, patrón,
--      emoción, gatillo, formato, dificultad). Solo la Edge Function
--      "tendencias" escribe; leen los miembros de la empresa.
--   3. pg_cron "tendencias-diarias" 10:30 UTC (con el secreto de Vault
--      de meta-insights).
-- Requiere v29 (cron_secret_ok) y v47.
-- ============================================================

create table trend_sources (
  id          bigint generated always as identity primary key,
  company_id  bigint not null references companies(id) on delete cascade,
  kind        text not null check (kind in ('youtube_busqueda','instagram_cuenta')),
  value       text not null check (char_length(value) between 2 and 80),
  active      boolean not null default true,
  last_error  text,
  last_run_at timestamptz,
  created_by  uuid references profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (company_id, kind, value)
);
alter table trend_sources enable row level security;
create policy "trend_sources_select" on trend_sources for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
create policy "trend_sources_write" on trend_sources for all to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')))
  with check (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke all on trend_sources from anon;
revoke update on trend_sources from authenticated;
grant update (active) on trend_sources to authenticated;
-- Máximo 8 fuentes por empresa (cuota de YouTube y de Meta).
create or replace function trend_sources_limite() returns trigger language plpgsql as $$
begin
  if (select count(*) from trend_sources where company_id = new.company_id) >= 8 then
    raise exception 'Máximo 8 fuentes de tendencias por empresa';
  end if;
  return new;
end $$;
drop trigger if exists trend_sources_limite on trend_sources;
create trigger trend_sources_limite before insert on trend_sources for each row execute function trend_sources_limite();

create table external_trends (
  id            bigint generated always as identity primary key,
  company_id    bigint not null references companies(id) on delete cascade,
  source_id     bigint references trend_sources(id) on delete cascade,
  platform      text not null check (platform in ('youtube','instagram')),
  external_id   text not null,
  author        text,                 -- canal o @cuenta pública
  title         text,
  thumbnail_url text,
  url           text,
  published_at  timestamptz,
  metrics       jsonb not null default '{}',   -- {views?, likes?, comments?, followers?}
  engagement    numeric(7,2),
  per_day       numeric(14,1),         -- visualizaciones (YouTube) o interacciones (Instagram) por día
  score         int check (score between 0 and 100),
  analysis      jsonb,                 -- {por_que, patron, emocion, gatillo, formato, dificultad}
  analysis_at   timestamptz,
  fetched_at    timestamptz not null default now(),
  unique (company_id, platform, external_id)
);
create index external_trends_company on external_trends (company_id, score desc);
alter table external_trends enable row level security;
create policy "external_trends_select" on external_trends for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
revoke all on external_trends from anon;
revoke insert, update, delete on external_trends from authenticated;

select cron.unschedule('tendencias-diarias') where exists (select 1 from cron.job where jobname = 'tendencias-diarias');
select cron.schedule('tendencias-diarias', '30 10 * * *', $$
  select net.http_post(
    url     := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/tendencias',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body    := '{"modo":"cron"}'::jsonb,
    timeout_milliseconds := 150000);
$$);

select json_build_object(
  'tablas', (select json_agg(relname order by relname) from pg_class where relname in ('trend_sources','external_trends') and relrowsecurity),
  'cron', (select json_agg(jobname) from cron.job where jobname = 'tendencias-diarias')
);
