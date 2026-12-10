-- ============================================================
-- MAHP — Esquema v68: Motor de Oportunidades IA — eventos, cola y crons
-- ============================================================
-- RFC-004 fases 3–12 (el modelo de datos es v67). Agrega:
--   opportunity_settings      configuración por empresa (ventana, generación automática del top 3)
--   opportunity_enqueue()     encola un evento de dominio (deduplicado; nunca hace fallar al que lo dispara)
--   disparadores (8 reglas del PO):
--     1 fecha nueva           calendar_events / company_topic_events  after insert
--     2 fecha próxima         cron diario (modo 'diario' de la función)
--     3 campaña creada        campaigns after insert
--     4 campaña actualizada   campaigns after update (nombre, objetivo, fechas, estado)
--     5 imagen de inspiración content_assets (purpose = 'inspiracion', kind imagen)
--     6 video de inspiración  content_assets (purpose = 'inspiracion', kind video)
--     7 "Generar ideas"       acción de la función
--     8 contenido publicado   meta_content_insights after insert
--   opportunity_claim_jobs()  toma trabajos de la cola (for update skip locked) — solo service role
--   get_opportunity_metrics() métricas del motor para la pantalla (observabilidad)
--   use_case 'oportunidades'  presupuesto de IA propio
--   crons: worker (cada minuto, solo si hay trabajo), diario (6:15 am centro), aprender (lunes)
-- ============================================================

-- 1. Configuración por empresa
create table if not exists opportunity_settings (
  company_id     bigint primary key references companies(id) on delete cascade,
  ventana_dias   int not null default 15 check (ventana_dias between 7 and 30),
  auto_generar   boolean not null default false,     -- generar propuestas del top 3 cada mañana (usa presupuesto de IA)
  updated_by     uuid references profiles(id) on delete set null,
  updated_at     timestamptz not null default now()
);
alter table opportunity_settings enable row level security;
drop policy if exists "opportunity_settings_select" on opportunity_settings;
create policy "opportunity_settings_select" on opportunity_settings for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
drop policy if exists "opportunity_settings_write" on opportunity_settings;
create policy "opportunity_settings_write" on opportunity_settings for insert to authenticated
  with check (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
drop policy if exists "opportunity_settings_update" on opportunity_settings;
create policy "opportunity_settings_update" on opportunity_settings for update to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')))
  with check (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke all on opportunity_settings from anon;
grant select, insert, update on opportunity_settings to authenticated;

-- 2. Encolar un evento de dominio. Retraso (debounce) igual a DEBOUNCE_MS de _shared/ai/oportunidades.ts.
create or replace function opportunity_enqueue(p_company bigint, p_kind text, p_ref text default null, p_payload jsonb default '{}')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_delay interval := case p_kind
    when 'fecha_nueva' then interval '10 minutes' when 'campana_creada' then interval '10 minutes'
    when 'campana_actualizada' then interval '10 minutes' when 'imagen_inspiracion' then interval '2 minutes'
    when 'video_inspiracion' then interval '2 minutes' when 'contenido_publicado' then interval '30 minutes'
    else interval '0' end;
begin
  if p_company is null then return; end if;
  insert into opportunity_jobs (company_id, kind, payload, dedupe_key, run_after)
  values (p_company, p_kind, coalesce(p_payload, '{}') || case when p_ref is null then '{}'::jsonb else jsonb_build_object('ref', p_ref) end,
          left(p_kind || ':' || coalesce(p_ref, 'empresa'), 160), now() + v_delay)
  on conflict (company_id, dedupe_key) where status in ('pendiente','procesando') do nothing;
exception when others then
  -- Un disparador nunca debe impedir guardar la fecha, la campaña o la publicación.
  raise warning 'opportunity_enqueue(%, %): %', p_company, p_kind, sqlerrm;
end;
$$;
revoke all on function opportunity_enqueue(bigint, text, text, jsonb) from public, anon, authenticated;
grant execute on function opportunity_enqueue(bigint, text, text, jsonb) to service_role;

-- 3. Disparadores
create or replace function trg_opp_calendar_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  begin
    for c in select id from companies where active
               and (new.scope = 'nacional' or (lower(city) = lower(new.city) and state = new.state)) loop
      perform opportunity_enqueue(c.id, 'fecha_nueva');
    end loop;
  exception when others then raise warning 'trg_opp_calendar_event: %', sqlerrm;
  end;
  return null;
end; $$;
drop trigger if exists opp_calendar_event on calendar_events;
create trigger opp_calendar_event after insert on calendar_events for each row execute function trg_opp_calendar_event();

create or replace function trg_opp_topic_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform opportunity_enqueue(new.company_id, 'fecha_nueva');
  return null;
end; $$;
drop trigger if exists opp_topic_event on company_topic_events;
create trigger opp_topic_event after insert on company_topic_events for each row execute function trg_opp_topic_event();

create or replace function trg_opp_campaign() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform opportunity_enqueue(new.company_id, 'campana_creada');
  elsif (new.name, new.objective, new.start_date, new.end_date, new.status)
        is distinct from (old.name, old.objective, old.start_date, old.end_date, old.status) then
    perform opportunity_enqueue(new.company_id, 'campana_actualizada');
  end if;
  return null;
end; $$;
drop trigger if exists opp_campaign on campaigns;
create trigger opp_campaign after insert or update on campaigns for each row execute function trg_opp_campaign();

create or replace function trg_opp_inspiracion() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.purpose = 'inspiracion' and new.deleted_at is null and new.kind in ('imagen','video')
     and (tg_op = 'INSERT' or old.purpose is distinct from new.purpose or old.current_version is distinct from new.current_version) then
    perform opportunity_enqueue(new.company_id, case new.kind when 'video' then 'video_inspiracion' else 'imagen_inspiracion' end, new.id::text);
  end if;
  return null;
end; $$;
drop trigger if exists opp_inspiracion on content_assets;
create trigger opp_inspiracion after insert or update of purpose, current_version on content_assets for each row execute function trg_opp_inspiracion();

create or replace function trg_opp_publicado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform opportunity_enqueue(new.company_id, 'contenido_publicado');
  return null;
end; $$;
drop trigger if exists opp_publicado on meta_content_insights;
create trigger opp_publicado after insert on meta_content_insights for each row execute function trg_opp_publicado();

-- Las funciones de disparador no se llaman directamente.
revoke all on function trg_opp_calendar_event() from public, anon, authenticated;
revoke all on function trg_opp_topic_event() from public, anon, authenticated;
revoke all on function trg_opp_campaign() from public, anon, authenticated;
revoke all on function trg_opp_inspiracion() from public, anon, authenticated;
revoke all on function trg_opp_publicado() from public, anon, authenticated;

-- 4. Tomar trabajos (worker). Los "procesando" de más de 10 min se liberan (la función murió).
create or replace function opportunity_claim_jobs(p_limit int default 5)
returns setof opportunity_jobs
language plpgsql
security definer
set search_path = public
as $$
begin
  update opportunity_jobs set status = 'pendiente', last_error = left(coalesce(last_error, '') || ' [liberado por tiempo]', 500)
   where status = 'procesando' and started_at < now() - interval '10 minutes';
  return query
  update opportunity_jobs j set status = 'procesando', attempts = least(j.attempts + 1, 10), started_at = now()
   where j.id in (select id from opportunity_jobs where status = 'pendiente' and run_after <= now()
                  order by run_after, id limit greatest(1, least(p_limit, 20)) for update skip locked)
  returning j.*;
end;
$$;
revoke all on function opportunity_claim_jobs(int) from public, anon, authenticated;
grant execute on function opportunity_claim_jobs(int) to service_role;
create index if not exists opportunity_jobs_empresa on opportunity_jobs (company_id, created_at desc);

-- 5. Métricas del motor (observabilidad). Empresa: las suyas; super_admin: cualquiera.
create or replace function get_opportunity_metrics(p_company_id bigint)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not (my_role() = 'super_admin' or p_company_id = my_company_id()) then raise exception 'Sin acceso'; end if;
  return json_build_object(
    'por_estado', (select coalesce(json_object_agg(status, n), '{}') from (select status, count(*) n from opportunities where company_id = p_company_id group by status) x),
    'cola', (select json_build_object(
               'pendientes', count(*) filter (where status = 'pendiente'),
               'errores_7d', count(*) filter (where status = 'error' and created_at > now() - interval '7 days'),
               'hechos_7d', count(*) filter (where status = 'hecho' and created_at > now() - interval '7 days'),
               'ultimo', max(finished_at))
             from opportunity_jobs where company_id = p_company_id),
    'propuestas', (select json_build_object(
               'total', count(*), 'aprobadas', count(*) filter (where status in ('aprobada','programada','publicada')),
               'rechazadas', count(*) filter (where status = 'rechazada'))
             from opportunity_proposals where company_id = p_company_id and created_at > now() - interval '30 days'),
    'ia_30d', (select json_build_object('llamadas', count(*), 'costo_usd', round(coalesce(sum(cost_usd), 0)::numeric, 4))
             from ai_usage where company_id = p_company_id and use_case = 'oportunidades' and created_at > now() - interval '30 days'),
    'formula', (select json_build_object('version', version, 'ambito', case when company_id is null then 'global' else 'empresa' end)
             from opportunity_formulas where (company_id = p_company_id or company_id is null) and status = 'activa'
             order by company_id nulls last limit 1),
    'propuesta_formula', (select id from opportunity_formulas where company_id = p_company_id and status = 'propuesta' order by created_at desc limit 1)
  );
end;
$$;
revoke all on function get_opportunity_metrics(bigint) from public, anon;
grant execute on function get_opportunity_metrics(bigint) to authenticated;

-- 6. Presupuesto de IA propio
alter table ai_usage drop constraint if exists ai_usage_use_case_check;
alter table ai_usage add constraint ai_usage_use_case_check
  check (use_case in ('social_respuesta','playground','calendario','aprendizaje','campanas','contenido','inspiracion','predictivo','contenido_ia','oportunidades'));

-- 7. Crons (mismo secreto que los demás: vault 'meta_insights_cron_secret')
select cron.unschedule(jobname) from cron.job where jobname in ('oportunidades-worker','oportunidades-diario','oportunidades-aprender');
select cron.schedule('oportunidades-worker', '* * * * *', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/oportunidades',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"worker"}'::jsonb, timeout_milliseconds := 150000)
   where exists (select 1 from opportunity_jobs where status = 'pendiente' and run_after <= now()); $$);
select cron.schedule('oportunidades-diario', '15 12 * * *', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/oportunidades',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"diario"}'::jsonb, timeout_milliseconds := 150000); $$);
select cron.schedule('oportunidades-aprender', '0 13 * * 1', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/oportunidades',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"aprender"}'::jsonb, timeout_milliseconds := 150000); $$);

select json_build_object(
  'settings_rls', (select relrowsecurity from pg_class where relname = 'opportunity_settings'),
  'triggers', (select json_agg(tgname order by tgname) from pg_trigger where tgname like 'opp\_%'),
  'funciones', (select json_agg(proname order by proname) from pg_proc where proname in ('opportunity_enqueue','opportunity_claim_jobs','get_opportunity_metrics')),
  'cron', (select json_agg(jobname order by jobname) from cron.job where jobname like 'oportunidades%'),
  'use_case', (select pg_get_constraintdef(oid) from pg_constraint where conname = 'ai_usage_use_case_check')
);
