-- ============================================================
-- MAHP — Esquema v40: Contenido maestro (biblioteca de contenido
-- de alto rendimiento + análisis con IA)
-- ============================================================
-- Qué agrega (aditiva; no modifica datos existentes):
--   1. content_metric_snapshots: foto de las cifras de cada pieza en
--      cada corrida de meta-insights (historial de rendimiento). Antes
--      cada corrida sobrescribía la cifra anterior.
--   2. content_hub_settings: pesos del índice de rendimiento, umbral de
--      "destacado" y edad mínima, por empresa. Lo cambia SOLO el
--      company_admin (y super_admin) — decisión del PO, 2026-11-30.
--   3. content_library_categories: categorías configurables por empresa
--      (las 7 iniciales se crean con content_library_seed()).
--   4. content_library: biblioteca privada de contenido valioso. La
--      crea la Edge Function contenido-maestro (copia la imagen al
--      bucket "contenido"); admin y director editan categoría,
--      etiquetas, notas, campaña y estado, y pueden quitarla. Todos los
--      miembros de la empresa la consultan (decisión del PO, 2026-11-30).
--      El análisis de IA (ai_analysis) solo lo escribe la función.
--   5. Bucket privado "contenido" (5 MB, imágenes), carpeta por empresa.
--   6. ai_usage.use_case admite 'contenido'.
-- Requiere v28, v29 y v39.
-- ============================================================

-- 1. Historial de métricas
create table content_metric_snapshots (
  id           bigint generated always as identity primary key,
  company_id   bigint not null references companies(id) on delete cascade,
  channel      text not null check (channel in ('facebook','instagram')),
  media_id     text not null,
  captured_at  timestamptz not null default now(),
  metrics      jsonb not null default '{}'
);
create index content_metric_snapshots_media_idx on content_metric_snapshots (company_id, channel, media_id, captured_at);
alter table content_metric_snapshots enable row level security;
create policy "content_snapshots_select" on content_metric_snapshots for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
revoke all on content_metric_snapshots from anon;
revoke insert, update, delete on content_metric_snapshots from authenticated;

-- 2. Ajustes del índice
create table content_hub_settings (
  company_id     bigint primary key references companies(id) on delete cascade,
  weights        jsonb not null default '{}',
  threshold      int not null default 80 check (threshold between 1 and 100),
  min_age_hours  int not null default 48 check (min_age_hours between 0 and 720),
  updated_by     uuid references profiles(id) on delete set null,
  updated_at     timestamptz not null default now()
);
alter table content_hub_settings enable row level security;
create policy "content_settings_select" on content_hub_settings for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
create policy "content_settings_insert" on content_hub_settings for insert to authenticated
  with check (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() = 'company_admin'));
create policy "content_settings_update" on content_hub_settings for update to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() = 'company_admin'))
  with check (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() = 'company_admin'));
revoke all on content_hub_settings from anon;
revoke delete on content_hub_settings from authenticated;

-- 3. Categorías
create table content_library_categories (
  id          bigint generated always as identity primary key,
  company_id  bigint not null references companies(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 60),
  position    int not null default 0,
  created_at  timestamptz not null default now(),
  unique (company_id, name)
);
alter table content_library_categories enable row level security;
create policy "content_categories_select" on content_library_categories for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
create policy "content_categories_write" on content_library_categories for all to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')))
  with check (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke all on content_library_categories from anon;

-- Las 7 categorías iniciales, una sola vez por empresa.
create or replace function content_library_seed(p_company_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (my_role() = 'super_admin' or (p_company_id = my_company_id() and my_role() in ('company_admin','director'))) then
    raise exception 'No autorizado';
  end if;
  if exists (select 1 from content_library_categories where company_id = p_company_id) then return; end if;
  insert into content_library_categories (company_id, name, position)
  select p_company_id, n, o from unnest(array[
    'Historias exitosas','Reels exitosos','Publicaciones exitosas','Campañas exitosas',
    'Contenido estacional','Contenido para replicar','Ideas pendientes']) with ordinality as t(n, o);
end $$;
revoke execute on function content_library_seed(bigint) from public, anon;
grant execute on function content_library_seed(bigint) to authenticated;

-- 4. Biblioteca
create table content_library (
  id               bigint generated always as identity primary key,
  company_id       bigint not null references companies(id) on delete cascade,
  channel          text not null check (channel in ('facebook','instagram')),
  media_id         text not null,
  media_type       text,
  caption          text,
  permalink        text,
  published_at     timestamptz,
  image_path       text,          -- copia en el bucket "contenido": <company_id>/<media_id>.<ext>
  image_ref        text,          -- URL original de Meta (caduca), solo como referencia
  metrics_at_save  jsonb not null default '{}',
  score_at_save    int check (score_at_save between 0 and 100),
  category_id      bigint references content_library_categories(id) on delete set null,
  tags             text[] not null default '{}',
  notes            text check (char_length(notes) <= 2000),
  campaign         text check (char_length(campaign) <= 120),
  status           text not null default 'guardado'
                   check (status in ('guardado','para_replicar','replicado','archivado')),
  ai_analysis      jsonb,
  ai_analysis_at   timestamptz,
  saved_by         uuid references profiles(id) on delete set null,
  saved_at         timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (company_id, channel, media_id),
  check (image_path is null or split_part(image_path, '/', 1) = company_id::text)
);
create index content_library_company_idx on content_library (company_id, saved_at desc);
alter table content_library enable row level security;
create policy "content_library_select" on content_library for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
create policy "content_library_update" on content_library for update to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')))
  with check (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
create policy "content_library_delete" on content_library for delete to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke all on content_library from anon;
revoke insert, update on content_library from authenticated;
grant update (category_id, tags, notes, campaign, status, updated_at) on content_library to authenticated;

-- 5. Bucket de imágenes de la biblioteca
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('contenido', 'contenido', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

drop policy if exists "contenido_select" on storage.objects;
create policy "contenido_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'contenido'
         and (public.my_role() = 'super_admin'
              or (storage.foldername(name))[1] = public.my_company_id()::text));

-- 6. Uso de IA
alter table ai_usage drop constraint if exists ai_usage_use_case_check;
alter table ai_usage add constraint ai_usage_use_case_check
  check (use_case in ('social_respuesta','playground','calendario','aprendizaje','campanas','contenido'));

select json_build_object(
  'tablas', (select json_agg(relname order by relname) from pg_class
             where relname in ('content_metric_snapshots','content_hub_settings','content_library_categories','content_library') and relrowsecurity),
  'bucket', (select id from storage.buckets where id = 'contenido'),
  'uso', (select pg_get_constraintdef(oid) from pg_constraint where conname = 'ai_usage_use_case_check')
);
