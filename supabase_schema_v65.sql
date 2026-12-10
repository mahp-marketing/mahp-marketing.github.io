-- ============================================================
-- MAHP — Esquema v65: Contenido IA (Centro de Operaciones de Contenido)
-- ============================================================
-- Diseño: docs/MODULO-CONTENIDO-IA.md (PO 2026-12-09: stack actual,
-- prompts primero, reutilizar campañas y base de conocimiento).
--   content_folders         carpetas anidables de la biblioteca
--   content_assets          archivos subidos y textos generados guardados
--   content_asset_versions  historial de versiones de cada activo
--   brand_profiles          contexto de marca (tono, paleta, público, metas)
--   content_generations     historial de acciones / constructor (solo la función escribe)
--   content_agent_threads / content_agent_messages  chat del agente (solo la función escribe mensajes)
--   bucket privado "contenido-ia" (50 MB por archivo)
--   use_case 'contenido_ia' para el presupuesto de IA
-- Visibilidad: toda la empresa. Crear/subir: company_admin, director,
-- collaborator. Editar/borrar activos: autor, company_admin, director.
-- La política de SELECT de content_assets NO filtra deleted_at a
-- propósito (lección de v16/v18): la papelera es un UPDATE normal.
-- ============================================================

-- 1. Carpetas
create table if not exists content_folders (
  id          bigint generated always as identity primary key,
  company_id  bigint not null references companies(id) on delete cascade,
  parent_id   bigint references content_folders(id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 80),
  created_by  uuid references profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);
create unique index if not exists content_folders_nombre_unico
  on content_folders (company_id, coalesce(parent_id, 0), lower(name));
alter table content_folders enable row level security;
create policy "content_folders_select" on content_folders for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
create policy "content_folders_insert" on content_folders for insert to authenticated
  with check (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director','collaborator')));
create policy "content_folders_update" on content_folders for update to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and (my_role() in ('company_admin','director') or created_by = auth.uid())))
  with check (my_role() = 'super_admin' or company_id = my_company_id());
create policy "content_folders_delete" on content_folders for delete to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and (my_role() in ('company_admin','director') or created_by = auth.uid())));

-- 2. Contexto de marca
create table if not exists brand_profiles (
  company_id   bigint primary key references companies(id) on delete cascade,
  description  text check (char_length(description) <= 2000),
  audience     text check (char_length(audience) <= 1500),
  tone         text check (char_length(tone) <= 800),
  tone_words   text[] not null default '{}' check (cardinality(tone_words) <= 12),
  avoid        text check (char_length(avoid) <= 800),
  palette      jsonb not null default '[]' check (jsonb_typeof(palette) = 'array' and jsonb_array_length(palette) <= 10),
  fonts        text check (char_length(fonts) <= 200),
  goals        text check (char_length(goals) <= 1000),
  languages    text[] not null default '{es}' check (cardinality(languages) between 1 and 5),
  updated_by   uuid references profiles(id) on delete set null,
  updated_at   timestamptz not null default now()
);
alter table brand_profiles enable row level security;
create policy "brand_profiles_select" on brand_profiles for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
create policy "brand_profiles_insert" on brand_profiles for insert to authenticated
  with check (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
create policy "brand_profiles_update" on brand_profiles for update to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')))
  with check (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));

-- 3. Generaciones (acciones y constructor). Solo la Edge Function inserta.
create table if not exists content_generations (
  id           bigint generated always as identity primary key,
  company_id   bigint not null references companies(id) on delete cascade,
  action       text not null check (char_length(action) between 2 and 40),
  inputs       jsonb not null default '{}',
  output       jsonb,
  status       text not null default 'ok' check (status in ('ok','fallida')),
  campaign_id  bigint references campaigns(id) on delete set null,
  ai_usage_id  bigint references ai_usage(id) on delete set null,
  created_by   uuid references profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists content_generations_empresa on content_generations (company_id, created_at desc);
alter table content_generations enable row level security;
create policy "content_generations_select" on content_generations for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
create policy "content_generations_update" on content_generations for update to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and (my_role() in ('company_admin','director') or created_by = auth.uid())))
  with check (my_role() = 'super_admin' or company_id = my_company_id());
create policy "content_generations_delete" on content_generations for delete to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and (my_role() in ('company_admin','director') or created_by = auth.uid())));
revoke insert on content_generations from authenticated;
revoke update on content_generations from authenticated;
grant update (campaign_id) on content_generations to authenticated;

-- 4. Activos
-- array_to_string es "stable" en Postgres y no se admite en una columna
-- generada; para text[] su resultado no cambia, así que se envuelve como immutable.
create or replace function f_tags_texto(t text[])
returns text language sql immutable parallel safe set search_path = public as $$
  select coalesce(array_to_string(t, ' '), '');
$$;

create table if not exists content_assets (
  id              bigint generated always as identity primary key,
  company_id      bigint not null references companies(id) on delete cascade,
  folder_id       bigint references content_folders(id) on delete set null,
  campaign_id     bigint references campaigns(id) on delete set null,
  kind            text not null check (kind in ('imagen','video','audio','pdf','plantilla','texto')),
  origin          text not null default 'subido' check (origin in ('subido','generado')),
  title           text not null check (char_length(btrim(title)) between 1 and 200),
  description     text check (char_length(description) <= 2000),
  tags            text[] not null default '{}' check (cardinality(tags) <= 20),
  storage_path    text,
  mime_type       text,
  size_bytes      bigint check (size_bytes is null or size_bytes >= 0),
  body            jsonb,
  current_version int not null default 1 check (current_version >= 1),
  ai_summary      jsonb,
  ai_summary_at   timestamptz,
  generation_id   bigint references content_generations(id) on delete set null,
  created_by      uuid references profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  fts             tsvector generated always as (
                    setweight(to_tsvector('spanish', f_unaccent(title)), 'A') ||
                    setweight(to_tsvector('spanish', f_unaccent(coalesce(description, ''))), 'B') ||
                    setweight(to_tsvector('spanish', f_unaccent(f_tags_texto(tags))), 'B')) stored,
  check (storage_path is null or split_part(storage_path, '/', 1) = company_id::text),
  check (kind = 'texto' or storage_path is not null),
  check (kind <> 'texto' or body is not null)
);
create index if not exists content_assets_empresa on content_assets (company_id, deleted_at, updated_at desc);
create index if not exists content_assets_tags on content_assets using gin (tags);
create index if not exists content_assets_fts on content_assets using gin (fts);
create index if not exists content_assets_campana on content_assets (campaign_id) where campaign_id is not null;
alter table content_assets enable row level security;
create policy "content_assets_select" on content_assets for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
create policy "content_assets_insert" on content_assets for insert to authenticated
  with check (my_role() = 'super_admin'
              or (company_id = my_company_id() and my_role() in ('company_admin','director','collaborator') and created_by = auth.uid()));
create policy "content_assets_update" on content_assets for update to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and (my_role() in ('company_admin','director') or created_by = auth.uid())))
  with check (my_role() = 'super_admin' or company_id = my_company_id());
create policy "content_assets_delete" on content_assets for delete to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and (my_role() in ('company_admin','director') or created_by = auth.uid())));
-- El análisis de IA lo escribe solo la función.
revoke update on content_assets from authenticated;
grant update (folder_id, campaign_id, title, description, tags, storage_path, mime_type, size_bytes, body,
              current_version, updated_at, deleted_at) on content_assets to authenticated;

-- 5. Versiones
create table if not exists content_asset_versions (
  id           bigint generated always as identity primary key,
  asset_id     bigint not null references content_assets(id) on delete cascade,
  company_id   bigint not null references companies(id) on delete cascade,
  version      int not null check (version >= 1),
  storage_path text check (storage_path is null or split_part(storage_path, '/', 1) = company_id::text),
  mime_type    text,
  size_bytes   bigint,
  body         jsonb,
  note         text check (char_length(note) <= 300),
  created_by   uuid references profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  unique (asset_id, version)
);
alter table content_asset_versions enable row level security;
create policy "content_versions_select" on content_asset_versions for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
create policy "content_versions_insert" on content_asset_versions for insert to authenticated
  with check (my_role() = 'super_admin'
              or (company_id = my_company_id() and my_role() in ('company_admin','director','collaborator') and created_by = auth.uid()
                  and exists (select 1 from content_assets a where a.id = asset_id and a.company_id = content_asset_versions.company_id)));

-- 6. Agente: hilos y mensajes (los mensajes los escribe solo la función)
create table if not exists content_agent_threads (
  id           bigint generated always as identity primary key,
  company_id   bigint not null references companies(id) on delete cascade,
  title        text not null default 'Nueva conversación' check (char_length(title) between 1 and 120),
  campaign_id  bigint references campaigns(id) on delete set null,
  created_by   uuid references profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists content_agent_threads_empresa on content_agent_threads (company_id, updated_at desc);
alter table content_agent_threads enable row level security;
create policy "content_threads_select" on content_agent_threads for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
create policy "content_threads_delete" on content_agent_threads for delete to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and (my_role() in ('company_admin','director') or created_by = auth.uid())));
create policy "content_threads_update" on content_agent_threads for update to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and (my_role() in ('company_admin','director') or created_by = auth.uid())))
  with check (my_role() = 'super_admin' or company_id = my_company_id());
revoke insert, update on content_agent_threads from authenticated;
grant update (title, campaign_id) on content_agent_threads to authenticated;

create table if not exists content_agent_messages (
  id           bigint generated always as identity primary key,
  thread_id    bigint not null references content_agent_threads(id) on delete cascade,
  company_id   bigint not null references companies(id) on delete cascade,
  role         text not null check (role in ('user','assistant')),
  content      text not null check (char_length(content) <= 20000),
  tools_used   jsonb not null default '[]',
  asset_ids    bigint[] not null default '{}',
  ai_usage_id  bigint references ai_usage(id) on delete set null,
  created_by   uuid references profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists content_agent_messages_hilo on content_agent_messages (thread_id, id);
alter table content_agent_messages enable row level security;
create policy "content_messages_select" on content_agent_messages for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
revoke insert, update, delete on content_agent_messages from authenticated;

-- 7. Uso de almacenamiento de la empresa (activos vigentes + versiones anteriores)
create or replace function content_storage_usage()
returns bigint language sql stable security invoker set search_path = public as $$
  select coalesce((select sum(size_bytes) from content_assets where company_id = my_company_id() and storage_path is not null), 0)
       + coalesce((select sum(v.size_bytes) from content_asset_versions v
                   join content_assets a on a.id = v.asset_id
                   where v.company_id = my_company_id() and v.storage_path is distinct from a.storage_path), 0);
$$;
grant execute on function content_storage_usage() to authenticated;

-- 8. Bucket privado
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('contenido-ia', 'contenido-ia', false, 52428800, array[
  'image/jpeg','image/png','image/webp','image/gif','image/svg+xml',
  'video/mp4','video/quicktime','video/webm',
  'audio/mpeg','audio/mp4','audio/x-m4a','audio/wav','audio/x-wav','audio/ogg','audio/webm',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain','text/markdown'
])
on conflict (id) do nothing;

drop policy if exists "contenido_ia_select" on storage.objects;
create policy "contenido_ia_select" on storage.objects for select to authenticated
  using (bucket_id = 'contenido-ia'
         and (public.my_role() = 'super_admin' or (storage.foldername(name))[1] = public.my_company_id()::text));
drop policy if exists "contenido_ia_insert" on storage.objects;
create policy "contenido_ia_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'contenido-ia'
              and (public.my_role() = 'super_admin'
                   or ((storage.foldername(name))[1] = public.my_company_id()::text
                       and public.my_role() in ('company_admin','director','collaborator'))));
drop policy if exists "contenido_ia_delete" on storage.objects;
create policy "contenido_ia_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'contenido-ia'
         and (public.my_role() = 'super_admin'
              or ((storage.foldername(name))[1] = public.my_company_id()::text
                  and (public.my_role() in ('company_admin','director') or owner = auth.uid()))));

-- 9. Uso de IA
alter table ai_usage drop constraint if exists ai_usage_use_case_check;
alter table ai_usage add constraint ai_usage_use_case_check
  check (use_case in ('social_respuesta','playground','calendario','aprendizaje','campanas','contenido','inspiracion','predictivo','contenido_ia'));

select json_build_object(
  'tablas', (select json_agg(relname order by relname) from pg_class
             where relname in ('content_folders','brand_profiles','content_generations','content_assets',
                               'content_asset_versions','content_agent_threads','content_agent_messages') and relrowsecurity),
  'bucket', (select id from storage.buckets where id = 'contenido-ia'),
  'uso', (select pg_get_constraintdef(oid) from pg_constraint where conname = 'ai_usage_use_case_check')
);
