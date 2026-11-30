-- ============================================================
-- MAHP — Esquema v41: Contenido maestro, cierre de brechas (fase 2.5)
-- ============================================================
-- Qué agrega (aditiva; no borra datos):
--   1. meta_content_insights:
--        original_status  'disponible' | 'eliminado' — meta-insights
--                         comprueba en Meta las piezas guardadas en la
--                         biblioteca que ya no aparecen en el listado.
--        metrics_updated_at  cuándo se pidieron las cifras a Meta por
--                         última vez (sincronización incremental).
--        metrics_final    true cuando Meta envió las cifras finales de
--                         una historia (webhook story_insights).
--   2. content_library: original_status (copia del de arriba) y
--      ai_analysis_by (quién pidió el análisis, para el registro).
--   3. content_library_notes: varias notas por elemento, con autor y
--      fecha (decisión del PO, 2026-11-30). Escriben admin y director;
--      leen todos los miembros. La nota única anterior se copia como
--      primera nota (la columna notes se conserva, ya no se usa).
--   4. Registro de acciones (audit_log, v3) por trigger: guardar,
--      quitar, editar, analizar, nota, ajustes del índice.
-- Requiere v3 y v40.
-- ============================================================

alter table meta_content_insights
  add column if not exists original_status text not null default 'disponible'
    check (original_status in ('disponible','eliminado')),
  add column if not exists metrics_updated_at timestamptz,
  add column if not exists metrics_final boolean not null default false;

-- Lo ya guardado: sus cifras se pidieron en su última actualización.
update meta_content_insights set metrics_updated_at = updated_at where metrics_updated_at is null;

alter table content_library
  add column if not exists original_status text not null default 'disponible'
    check (original_status in ('disponible','eliminado')),
  add column if not exists ai_analysis_by uuid references profiles(id) on delete set null;

-- 3. Notas
create table content_library_notes (
  id          bigint generated always as identity primary key,
  library_id  bigint not null references content_library(id) on delete cascade,
  company_id  bigint not null references companies(id) on delete cascade,
  author_id   uuid references profiles(id) on delete set null default auth.uid(),
  body        text not null check (char_length(body) between 1 and 2000),
  created_at  timestamptz not null default now()
);
create index content_library_notes_item_idx on content_library_notes (library_id, created_at);
alter table content_library_notes enable row level security;
create policy "content_notes_select" on content_library_notes for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
-- La nota debe ser de un elemento de la MISMA empresa y a nombre de quien la escribe.
create policy "content_notes_insert" on content_library_notes for insert to authenticated
  with check (
    author_id = auth.uid()
    and exists (select 1 from content_library l where l.id = library_id and l.company_id = content_library_notes.company_id)
    and (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director'))));
-- Borra su autor, o el admin/director de la empresa.
create policy "content_notes_delete" on content_library_notes for delete to authenticated
  using (my_role() = 'super_admin'
         or (company_id = my_company_id() and (author_id = auth.uid() or my_role() in ('company_admin','director'))));
revoke all on content_library_notes from anon;
revoke update on content_library_notes from authenticated;

insert into content_library_notes (library_id, company_id, author_id, body, created_at)
select id, company_id, saved_by, notes, coalesce(updated_at, saved_at)
from content_library where coalesce(trim(notes), '') <> '';

-- 4. Registro de acciones
create or replace function content_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := auth.uid();
begin
  if tg_table_name = 'content_library' then
    if tg_op = 'INSERT' then
      insert into audit_log (actor_id, company_id, action, target_type, target_id, details)
      values (coalesce(v_actor, new.saved_by), new.company_id, 'contenido_guardado', 'content_library', new.id::text,
              jsonb_build_object('channel', new.channel, 'media_id', new.media_id, 'tipo', new.media_type));
    elsif tg_op = 'DELETE' then
      insert into audit_log (actor_id, company_id, action, target_type, target_id, details)
      values (v_actor, old.company_id, 'contenido_quitado', 'content_library', old.id::text,
              jsonb_build_object('channel', old.channel, 'media_id', old.media_id));
    else
      if new.ai_analysis_at is distinct from old.ai_analysis_at then
        insert into audit_log (actor_id, company_id, action, target_type, target_id, details)
        values (coalesce(v_actor, new.ai_analysis_by), new.company_id, 'contenido_analizado', 'content_library', new.id::text,
                jsonb_build_object('modelo', new.ai_analysis->>'modelo'));
      end if;
      if (new.category_id, new.status, new.tags, new.campaign) is distinct from (old.category_id, old.status, old.tags, old.campaign) then
        insert into audit_log (actor_id, company_id, action, target_type, target_id, details)
        values (v_actor, new.company_id, 'contenido_editado', 'content_library', new.id::text,
                jsonb_build_object('antes', jsonb_build_object('category_id', old.category_id, 'status', old.status, 'tags', old.tags, 'campaign', old.campaign),
                                   'despues', jsonb_build_object('category_id', new.category_id, 'status', new.status, 'tags', new.tags, 'campaign', new.campaign)));
      end if;
    end if;
  elsif tg_table_name = 'content_library_notes' then
    if tg_op = 'INSERT' then
      insert into audit_log (actor_id, company_id, action, target_type, target_id, details)
      values (coalesce(v_actor, new.author_id), new.company_id, 'contenido_nota', 'content_library', new.library_id::text, null);
    else
      insert into audit_log (actor_id, company_id, action, target_type, target_id, details)
      values (v_actor, old.company_id, 'contenido_nota_borrada', 'content_library', old.library_id::text, null);
    end if;
  elsif tg_table_name = 'content_hub_settings' then
    insert into audit_log (actor_id, company_id, action, target_type, target_id, details)
    values (coalesce(v_actor, new.updated_by), new.company_id, 'contenido_indice_cambiado', 'content_hub_settings', new.company_id::text,
            jsonb_build_object('antes', case when tg_op = 'UPDATE' then jsonb_build_object('weights', old.weights, 'threshold', old.threshold, 'min_age_hours', old.min_age_hours) end,
                               'despues', jsonb_build_object('weights', new.weights, 'threshold', new.threshold, 'min_age_hours', new.min_age_hours)));
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists content_library_audit on content_library;
create trigger content_library_audit after insert or update or delete on content_library
  for each row execute function content_audit();
drop trigger if exists content_notes_audit on content_library_notes;
create trigger content_notes_audit after insert or delete on content_library_notes
  for each row execute function content_audit();
drop trigger if exists content_settings_audit on content_hub_settings;
create trigger content_settings_audit after insert or update on content_hub_settings
  for each row execute function content_audit();

select json_build_object(
  'columnas', (select json_agg(table_name || '.' || column_name order by table_name, column_name) from information_schema.columns
               where (table_name = 'meta_content_insights' and column_name in ('original_status','metrics_updated_at','metrics_final'))
                  or (table_name = 'content_library' and column_name in ('original_status','ai_analysis_by'))),
  'notas', (select relrowsecurity from pg_class where relname = 'content_library_notes'),
  'notas_migradas', (select count(*) from content_library_notes),
  'triggers', (select json_agg(tgname order by tgname) from pg_trigger where tgname in ('content_library_audit','content_notes_audit','content_settings_audit'))
);
