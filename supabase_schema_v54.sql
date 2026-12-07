-- ============================================================
-- MAHP — Esquema v54: 🔮 Predictive Calendar (RFC-001 fase B)
-- ============================================================
-- Diseño: docs/RFC-001-PREDICTIVE-CALENDAR.md §16.5, §16.8, §16.13.
-- Las columnas ya existen desde v53 (kind, horizon_days, period_*, step,
-- progress, fecha, hora, objetivo, recursos, predictive_settings).
--   1. predictive_claim_run(): toma UNA corrida de calendario en cola o a
--      medias, con FOR UPDATE SKIP LOCKED y un candado de 3 minutos
--      (progress.lock_until). Solo service role.
--   2. pg_cron: worker cada minuto (sale de inmediato si no hay cola) y
--      generación semanal automática los domingos 12:00 UTC (6:00 am del
--      centro) para las empresas que la activaron (apagada por defecto, C2).
-- Requiere v53.
-- ============================================================

create or replace function predictive_claim_run()
returns setof predictive_runs
language sql security definer set search_path = public as $$
  update predictive_runs r
     set progress = r.progress || jsonb_build_object('lock_until', now() + interval '3 minutes'),
         status = case when r.status = 'en_cola' then 'generando' else r.status end
   where r.id = (
     select id from predictive_runs
      where kind = 'calendario' and status in ('en_cola', 'generando')
        and coalesce((progress->>'lock_until')::timestamptz, '-infinity'::timestamptz) < now()
      order by created_at
      limit 1
      for update skip locked)
  returning r.*;
$$;
revoke all on function predictive_claim_run() from public, anon, authenticated;
grant execute on function predictive_claim_run() to service_role;

create index if not exists predictive_runs_calendario on predictive_runs (company_id, created_at desc) where kind = 'calendario';

select cron.unschedule(j) from unnest(array['predictivo-worker','predictivo-semanal']) j
 where exists (select 1 from cron.job where jobname = j);
select cron.schedule('predictivo-worker', '* * * * *', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/predictivo',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"worker"}'::jsonb, timeout_milliseconds := 150000)
   where exists (select 1 from predictive_runs where kind = 'calendario' and status in ('en_cola','generando')); $$);
select cron.schedule('predictivo-semanal', '0 12 * * 0', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/predictivo',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"semanal"}'::jsonb, timeout_milliseconds := 150000); $$);

select json_build_object(
  'claim_fn', (select pg_get_function_identity_arguments(oid) is not null from pg_proc where proname = 'predictive_claim_run'),
  'cron', (select json_agg(jobname order by jobname) from cron.job where jobname like 'predictivo%')
);
