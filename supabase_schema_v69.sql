-- ============================================================
-- MAHP — Esquema v69: Contenido IA genera imágenes y videos reales (fal.ai)
-- ============================================================
-- Agrega:
--   content_assets.purpose 'marca'   biblioteca de marca (reutiliza content_assets y el bucket contenido-ia)
--   media_quotas                     límite mensual por empresa (default 60 imágenes y 10 videos)
--   media_usage                      uso del mes por empresa y tipo (mes calendario, hora del centro)
--   media_generations                cada imagen o video pedido a fal.ai (cola → webhook → listo / error)
--   consumir_cuota_media()           reserva una unidad de cuota, atómica — solo service role
--   devolver_cuota_media()           regresa la unidad si la generación falló — solo service role
--   get_cuota_media()                lo que queda del mes, para la pantalla
--   Realtime en media_generations    la galería se actualiza sola al terminar
-- Las funciones generate-image, generate-video y media-webhook escriben con service role;
-- el navegador solo lee. La llave de fal.ai (FAL_KEY) vive en los secrets de Supabase.
-- ============================================================

-- 1. Biblioteca de marca: un propósito más en content_assets
alter table content_assets drop constraint if exists content_assets_purpose_check;
alter table content_assets add constraint content_assets_purpose_check
  check (purpose in ('material','inspiracion','marca'));
create index if not exists content_assets_marca on content_assets (company_id) where purpose = 'marca' and deleted_at is null;

-- 2. Cuota mensual por empresa (si no hay fila se usan los defaults)
create table if not exists media_quotas (
  company_id    bigint primary key references companies(id) on delete cascade,
  imagenes_mes  int not null default 60 check (imagenes_mes between 0 and 10000),
  videos_mes    int not null default 10 check (videos_mes between 0 and 1000),
  updated_by    uuid references profiles(id) on delete set null,
  updated_at    timestamptz not null default now()
);
alter table media_quotas enable row level security;
drop policy if exists "media_quotas_select" on media_quotas;
create policy "media_quotas_select" on media_quotas for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
-- Solo el super admin cambia los límites (cuestan dinero real).
drop policy if exists "media_quotas_write" on media_quotas;
create policy "media_quotas_write" on media_quotas for all to authenticated
  using (my_role() = 'super_admin') with check (my_role() = 'super_admin');

-- 3. Uso del mes
create table if not exists media_usage (
  company_id  bigint not null references companies(id) on delete cascade,
  periodo     date not null,                         -- primer día del mes (hora del centro de México)
  tipo        text not null check (tipo in ('imagen','video')),
  usados      int not null default 0 check (usados >= 0),
  primary key (company_id, periodo, tipo)
);
alter table media_usage enable row level security;
drop policy if exists "media_usage_select" on media_usage;
create policy "media_usage_select" on media_usage for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());

-- 4. Generaciones
create table if not exists media_generations (
  id              bigint generated always as identity primary key,
  company_id      bigint not null references companies(id) on delete cascade,
  created_by      uuid references profiles(id) on delete set null,
  tipo            text not null check (tipo in ('imagen','video')),
  modelo          text not null check (char_length(modelo) <= 120),
  prompt          text not null check (char_length(btrim(prompt)) between 1 and 4000),
  tamano          text check (tamano in ('feed','vertical','story')),
  duracion        int check (duracion in (5, 10)),
  referencias     bigint[] not null default '{}' check (cardinality(referencias) <= 4),
  fuente_id       bigint references content_assets(id) on delete set null,   -- imagen de partida del video
  proposal_id     bigint references opportunity_proposals(id) on delete set null,
  opportunity_id  bigint references opportunities(id) on delete set null,
  estado          text not null default 'en_cola' check (estado in ('en_cola','procesando','lista','error')),
  fal_request_id  text unique,
  error           text check (char_length(error) <= 1000),
  asset_id        bigint references content_assets(id) on delete set null,
  periodo         date not null,
  cuota_devuelta  boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  completed_at    timestamptz,
  check (tipo <> 'video' or duracion is not null),
  check (tipo <> 'imagen' or tamano is not null)
);
create index if not exists media_generations_empresa on media_generations (company_id, created_at desc);
create index if not exists media_generations_propuesta on media_generations (proposal_id) where proposal_id is not null;
create index if not exists media_generations_pendientes on media_generations (created_at) where estado in ('en_cola','procesando');
alter table media_generations enable row level security;
drop policy if exists "media_generations_select" on media_generations;
create policy "media_generations_select" on media_generations for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
-- Sin insert/update/delete para authenticated: solo las funciones (service role).

-- 5. Periodo actual (mes calendario, hora del centro)
create or replace function media_periodo_actual()
returns date language sql stable set search_path = public as $$
  select date_trunc('month', now() at time zone 'America/Mexico_City')::date;
$$;

-- 6. Reservar una unidad de cuota (atómico: la fila de uso se bloquea al actualizar)
create or replace function consumir_cuota_media(p_company_id bigint, p_tipo text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_periodo date := media_periodo_actual();
  v_limite  int;
  v_ok      int;
begin
  if p_tipo not in ('imagen','video') then raise exception 'Tipo inválido'; end if;
  select case when p_tipo = 'imagen' then coalesce(q.imagenes_mes, 60) else coalesce(q.videos_mes, 10) end
    into v_limite
    from (select 1) x left join media_quotas q on q.company_id = p_company_id;

  insert into media_usage (company_id, periodo, tipo, usados)
  values (p_company_id, v_periodo, p_tipo, 0)
  on conflict (company_id, periodo, tipo) do nothing;

  update media_usage set usados = usados + 1
   where company_id = p_company_id and periodo = v_periodo and tipo = p_tipo and usados < v_limite
  returning 1 into v_ok;
  return v_ok is not null;
end;
$$;
revoke all on function consumir_cuota_media(bigint, text) from public, anon, authenticated;
grant execute on function consumir_cuota_media(bigint, text) to service_role;

-- 7. Devolver la unidad de una generación fallida (una sola vez por generación)
create or replace function devolver_cuota_media(p_generation_id bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare g media_generations%rowtype;
begin
  update media_generations set cuota_devuelta = true, updated_at = now()
   where id = p_generation_id and not cuota_devuelta
  returning * into g;
  if not found then return false; end if;
  update media_usage set usados = greatest(usados - 1, 0)
   where company_id = g.company_id and periodo = g.periodo and tipo = g.tipo;
  return true;
end;
$$;
revoke all on function devolver_cuota_media(bigint) from public, anon, authenticated;
grant execute on function devolver_cuota_media(bigint) to service_role;

-- 8. Cuota restante para la pantalla
create or replace function get_cuota_media(p_company_id bigint default null)
returns json language plpgsql stable security definer set search_path = public as $$
declare
  v_company bigint := coalesce(p_company_id, my_company_id());
  v_periodo date := media_periodo_actual();
begin
  if not (my_role() = 'super_admin' or v_company = my_company_id()) then raise exception 'Sin acceso'; end if;
  return (
    select json_build_object(
      'periodo', v_periodo,
      'imagenes', json_build_object('limite', coalesce(q.imagenes_mes, 60),
                    'usados', coalesce((select usados from media_usage where company_id = v_company and periodo = v_periodo and tipo = 'imagen'), 0)),
      'videos',   json_build_object('limite', coalesce(q.videos_mes, 10),
                    'usados', coalesce((select usados from media_usage where company_id = v_company and periodo = v_periodo and tipo = 'video'), 0)))
    from (select 1) x left join media_quotas q on q.company_id = v_company
  );
end;
$$;
revoke all on function get_cuota_media(bigint) from public, anon;
grant execute on function get_cuota_media(bigint) to authenticated;

-- 9. Realtime
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'media_generations') then
    alter publication supabase_realtime add table media_generations;
  end if;
end $$;

-- Verificación
select json_build_object(
  'tablas', (select json_agg(relname order by relname) from pg_class
             where relname in ('media_quotas','media_usage','media_generations') and relrowsecurity),
  'purpose', (select pg_get_constraintdef(oid) from pg_constraint where conname = 'content_assets_purpose_check'),
  'funciones', (select json_agg(proname order by proname) from pg_proc
                where proname in ('consumir_cuota_media','devolver_cuota_media','get_cuota_media','media_periodo_actual')),
  'realtime', (select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'media_generations')
);
