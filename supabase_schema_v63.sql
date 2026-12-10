-- ============================================================
-- MAHP — Esquema v63: fechas por tema en "Próximas fechas"
-- ============================================================
-- Pedido del PO (2026-12-09, plan aprobado): en el cuadro "Próximas fechas"
-- (Contenido Predictivo) se escribe un TEMA libre ("deportes", "moda"…) y la
-- IA, con búsqueda web real, encuentra fechas de los próximos 60 días
-- relacionadas, priorizadas por el giro de la empresa.
--   company_topic_events: fechas encontradas por tema, por empresa. Solo la
--   Edge Function predictivo (service role) escribe; cada fecha lleva la URL
--   de la página que la confirma.
--   hide_topic_event(id): "Ocultar" (admin o director, igual que
--   company_event_hidden para las fechas automáticas).
-- No toca calendar_events ni company_event_hidden.
-- (v62 fue solo código: motor de estrategias de Campañas con IA.)
-- ============================================================

create table if not exists company_topic_events (
  id          bigint generated always as identity primary key,
  company_id  bigint not null references companies(id) on delete cascade,
  topic       text not null check (char_length(topic) between 2 and 60),
  title       text not null check (char_length(title) between 3 and 160),
  kind        text not null check (kind in ('festivo','temporada','comercial','escolar','deportivo','cultural','gastronomico','turistico','otro')),
  starts_on   date not null,
  ends_on     date not null,
  source_url  text not null check (source_url ~ '^https?://'),
  status      text not null default 'confirmado' check (status in ('confirmado','por_confirmar')),
  reason      text check (reason is null or char_length(reason) <= 300),   -- por qué aplica al negocio
  alcance     text not null default 'mundial' check (alcance in ('mundial','nacional','local')),
  relevancia  text not null default 'media' check (relevancia in ('alta','media')),
  hidden_at   timestamptz,
  hidden_by   uuid references profiles(id) on delete set null,
  created_by  uuid references profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create unique index if not exists company_topic_events_unico on company_topic_events (company_id, lower(title), starts_on);
create index if not exists company_topic_events_vigentes on company_topic_events (company_id, ends_on) where hidden_at is null;
create index if not exists company_topic_events_busquedas on company_topic_events (company_id, created_at desc);

alter table company_topic_events enable row level security;
drop policy if exists "company_topic_events_select" on company_topic_events;
create policy "company_topic_events_select" on company_topic_events for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
-- Sin políticas de escritura: la función escribe (service role) y "Ocultar" va por RPC.
revoke all on company_topic_events from anon;
revoke insert, update, delete on company_topic_events from authenticated;
grant select on company_topic_events to authenticated;

-- Bitácora de búsquedas (límite diario y caché de 24 h por tema, aunque no encuentren nada).
create table if not exists company_topic_searches (
  id          bigint generated always as identity primary key,
  company_id  bigint not null references companies(id) on delete cascade,
  topic       text not null,
  found       int not null default 0,
  created_by  uuid references profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists company_topic_searches_empresa on company_topic_searches (company_id, created_at desc);
alter table company_topic_searches enable row level security;
-- Sin políticas: solo la función (service role) la usa.
revoke all on company_topic_searches from anon, authenticated;

create or replace function hide_topic_event(p_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_company bigint;
begin
  select company_id into v_company from company_topic_events where id = p_id;
  if v_company is null then raise exception 'Fecha no encontrada'; end if;
  if not (my_role() = 'super_admin' or (v_company = my_company_id() and my_role() in ('company_admin','director'))) then
    raise exception 'Solo el administrador o el director pueden ocultar fechas';
  end if;
  update company_topic_events set hidden_at = now(), hidden_by = auth.uid() where id = p_id and hidden_at is null;
end;
$$;
revoke all on function hide_topic_event(bigint) from public, anon;
grant execute on function hide_topic_event(bigint) to authenticated;

select 'v63 ok' as resultado,
  (select count(*) from company_topic_events) as fechas_tema,
  (select count(*) from pg_policies where tablename = 'company_topic_events') as politicas;
