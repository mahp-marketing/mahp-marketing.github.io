-- ============================================================
-- Esquema v79: promociones diarias y pausa
-- Pedido del PO (2026-12-15): que una promoción se envíe cada día a los
-- contactos nuevos y que la empresa la pueda pausar cuando quiera.
--   1. promo_schedules: repeat_daily, timezone, ends_at (opcional),
--      paused_at, last_run_at y sent_total.
--   2. promo_broadcasts.schedule_id: une los envíos de cada día. Una persona
--      recibe la misma promoción diaria UNA sola vez.
--   3. promo_pendientes() excluye a quien ya la recibió otro día;
--      promo_programada_reclamar() y el cron ignoran las pausadas;
--      promo_programada_siguiente() la deja lista para el día siguiente.
-- Requiere v78. Ejecutar completo, de una sola vez. Es idempotente y no
-- modifica datos existentes.
-- ============================================================
begin;

alter table promo_schedules
  add column if not exists repeat_daily boolean not null default false,
  add column if not exists timezone     text not null default 'America/Mexico_City',
  add column if not exists ends_at      timestamptz,
  add column if not exists paused_at    timestamptz,
  add column if not exists last_run_at  timestamptz,
  add column if not exists sent_total   int not null default 0;

alter table promo_broadcasts
  add column if not exists schedule_id bigint references promo_schedules(id) on delete set null;
create index if not exists promo_broadcasts_schedule_idx on promo_broadcasts (schedule_id) where schedule_id is not null;

drop function if exists promo_pendientes(bigint, bigint, timestamptz, text, text, int, bigint[]);
create or replace function promo_pendientes(
  p_company_id bigint, p_broadcast_id bigint, p_desde timestamptz, p_channel text, p_tag text, p_limite int,
  p_ids bigint[] default null,       -- prueba a personas elegidas (customer_identities.id)
  p_schedule_id bigint default null  -- promoción diaria: excluye a quien ya la recibió
) returns table (id bigint, channel text, external_id text, total bigint)
language sql stable security definer set search_path = public as $$
  select ci.id, ci.channel::text, ci.external_id::text, count(*) over () as total
  from customer_identities ci
  join customers c on c.id = ci.customer_id
  where ci.company_id = p_company_id
    and ci.last_inbound_at >= p_desde
    and not c.promo_opt_out
    and (p_channel is null or ci.channel = p_channel)
    and (p_tag is null or p_tag = any (c.tags))
    and (p_ids is null or ci.id = any (p_ids))
    and not exists (select 1 from promo_broadcast_recipients r
                    where r.broadcast_id = p_broadcast_id and r.identity_id = ci.id)
    -- Un fallo de otro día se reintenta; un envío interrumpido no, porque pudo haber llegado.
    and not exists (select 1 from promo_broadcasts b
                    join promo_broadcast_recipients r on r.broadcast_id = b.id
                    where b.schedule_id = p_schedule_id and r.identity_id = ci.id
                      and (r.status = 'enviado' or r.error = 'envío interrumpido'))
  -- Primero a quien se le vence antes la ventana de 24 h.
  order by ci.last_inbound_at
  limit greatest(1, least(p_limite, 500));
$$;

create or replace function promo_programada_reclamar() returns setof promo_schedules
language sql security definer set search_path = public as $$
  update promo_schedules s
     set status = 'enviando', locked_until = now() + interval '5 minutes'
   where s.id = (
     select x.id from promo_schedules x
      where x.paused_at is null
        and ((x.status = 'programada' and x.send_at <= now())
          or (x.status = 'enviando' and (x.locked_until is null or x.locked_until < now())))
      order by x.send_at
      for update skip locked limit 1)
  returning s.*;
$$;

-- Deja la diaria lista para su próximo día a la misma hora local, o la termina si pasó su fecha final.
create or replace function promo_programada_siguiente(p_id bigint, p_enviados int default 0, p_corrio boolean default true)
returns text language plpgsql security definer set search_path = public as $$
declare s promo_schedules; v timestamptz; v_fin boolean;
begin
  select * into s from promo_schedules where id = p_id and repeat_daily and status in ('programada','enviando') for update;
  if not found then return null; end if;
  v := s.send_at;
  loop
    v := ((v at time zone s.timezone) + interval '1 day') at time zone s.timezone;
    exit when v > now();
  end loop;
  v_fin := s.ends_at is not null and v > s.ends_at;
  update promo_schedules set
    status = case when v_fin then 'terminada' else 'programada' end,
    finished_at = case when v_fin then now() end,
    send_at = case when v_fin then s.send_at else v end,
    broadcast_id = case when v_fin then s.broadcast_id end,
    locked_until = null, detail = null,
    last_run_at = case when p_corrio then now() else s.last_run_at end,
    sent_total = s.sent_total + greatest(0, p_enviados)
  where id = p_id;
  return case when v_fin then 'terminada' else 'programada' end;
end $$;

revoke execute on function promo_pendientes(bigint, bigint, timestamptz, text, text, int, bigint[], bigint) from public, anon, authenticated;
revoke execute on function promo_programada_reclamar() from public, anon, authenticated;
revoke execute on function promo_programada_siguiente(bigint, int, boolean) from public, anon, authenticated;
grant execute on function promo_pendientes(bigint, bigint, timestamptz, text, text, int, bigint[], bigint) to service_role;
grant execute on function promo_programada_reclamar() to service_role;
grant execute on function promo_programada_siguiente(bigint, int, boolean) to service_role;

select cron.unschedule('promociones-programadas') where exists (select 1 from cron.job where jobname = 'promociones-programadas');
select cron.schedule('promociones-programadas', '* * * * *', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/promociones',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"programadas"}'::jsonb, timeout_milliseconds := 150000)
   where exists (select 1 from promo_schedules
                 where paused_at is null
                   and ((status = 'programada' and send_at <= now())
                     or (status = 'enviando' and (locked_until is null or locked_until < now())))); $$);

commit;

select 'v79 ok' as resultado,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'promo_schedules'
    and column_name in ('repeat_daily','timezone','ends_at','paused_at','last_run_at','sent_total')) as columnas,
  (select count(*) from cron.job where jobname = 'promociones-programadas') as cron;
