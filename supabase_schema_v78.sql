-- ============================================================
-- Esquema v78: promociones programadas
-- Pedido del PO (2026-12-15): cargar una promoción y programarla (p. ej. a
-- las 12 de la noche) para todos los contactos que la puedan recibir.
--   1. promo_schedules: una fila por promoción programada. Solo escribe la
--      función promociones; leen admin, director y super_admin.
--      Los destinatarios se calculan A LA HORA DEL ENVÍO: quien escribió en
--      las últimas 24 h (regla de Meta) y no pidió "No enviar".
--   2. promo_pendientes(): a quién falta enviarle. Permite mandar por tandas
--      sin tope de 200 y sin repetir a nadie.
--   3. promo_programada_reclamar(): toma una promoción vencida sin que dos
--      procesos la envíen a la vez.
--   4. Cron 'promociones-programadas' (cada minuto): solo llama a la función
--      si hay algo por enviar.
-- Requiere v42 y v29 (cron_secret_ok). Ejecutar completo, de una sola vez.
-- Es idempotente y no modifica datos existentes.
-- ============================================================

create table if not exists promo_schedules (
  id              bigint generated always as identity primary key,
  company_id      bigint not null references companies(id) on delete cascade,
  created_by      uuid references profiles(id) on delete set null,
  message         text not null default '' check (char_length(message) <= 1000),
  filters         jsonb not null default '{}',   -- {channel, tag, prueba, identidades:[id], adjuntos:[{ruta,tipo}]}
  send_at         timestamptz not null,
  status          text not null default 'programada'
                  check (status in ('programada','enviando','terminada','cancelada','error')),
  detail          text,                          -- motivo cuando no se envió
  broadcast_id    bigint references promo_broadcasts(id) on delete set null,
  locked_until    timestamptz,
  created_at      timestamptz not null default now(),
  finished_at     timestamptz
);
create index if not exists promo_schedules_company_idx on promo_schedules (company_id, send_at desc);
create index if not exists promo_schedules_due_idx on promo_schedules (send_at) where status in ('programada','enviando');

alter table promo_schedules enable row level security;
drop policy if exists "promo_schedules_select" on promo_schedules;
create policy "promo_schedules_select" on promo_schedules for select to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke all on promo_schedules from anon;
revoke insert, update, delete on promo_schedules from authenticated;
grant select on promo_schedules to authenticated;
grant all on promo_schedules to service_role;

-- Nadie recibe dos veces el mismo envío.
create unique index if not exists promo_recipients_unico on promo_broadcast_recipients (broadcast_id, identity_id);

create or replace function promo_pendientes(
  p_company_id bigint, p_broadcast_id bigint, p_desde timestamptz, p_channel text, p_tag text, p_limite int,
  p_ids bigint[] default null   -- prueba a personas elegidas (customer_identities.id)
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
      where (x.status = 'programada' and x.send_at <= now())
         or (x.status = 'enviando' and (x.locked_until is null or x.locked_until < now()))
      order by x.send_at
      for update skip locked limit 1)
  returning s.*;
$$;

revoke execute on function promo_pendientes(bigint, bigint, timestamptz, text, text, int, bigint[]) from public, anon, authenticated;
revoke execute on function promo_programada_reclamar() from public, anon, authenticated;
grant execute on function promo_pendientes(bigint, bigint, timestamptz, text, text, int, bigint[]) to service_role;
grant execute on function promo_programada_reclamar() to service_role;

-- Cron cada minuto (mismo secreto que los demás).
select cron.unschedule('promociones-programadas') where exists (select 1 from cron.job where jobname = 'promociones-programadas');
select cron.schedule('promociones-programadas', '* * * * *', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/promociones',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"programadas"}'::jsonb, timeout_milliseconds := 150000)
   where exists (select 1 from promo_schedules
                 where (status = 'programada' and send_at <= now())
                    or (status = 'enviando' and (locked_until is null or locked_until < now()))); $$);

select 'v78 ok' as resultado,
  (select relrowsecurity from pg_class where relname = 'promo_schedules') as rls,
  (select count(*) from cron.job where jobname = 'promociones-programadas') as cron;
