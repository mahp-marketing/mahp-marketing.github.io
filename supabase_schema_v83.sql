-- ============================================================
-- Esquema v83: quita las claves globales de piezas y etiquetas
-- (paso B de 2)
-- Performance Intelligence Engine, Fase 0 (RFC-008).
--
-- Aplicar SOLO después de:
--   1. v82 aplicada;
--   2. meta-insights y predictivo desplegados con onConflict por empresa;
--   3. uno o dos días de corridas sin errores.
--
-- Quita UNIQUE (channel, media_id) y UNIQUE (source, channel, media_id).
-- En su lugar deja índices NO únicos sobre las mismas columnas, para que
-- cualquier consulta que buscaba por esas columnas siga igual de rápida.
-- No inserta, modifica ni borra filas. Idempotente.
-- Reversión: supabase_schema_v83_revertir.sql
-- ============================================================
begin;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'meta_content_insights_empresa_media_key')
     or not exists (select 1 from pg_constraint where conname = 'content_features_empresa_media_key') then
    raise exception 'v83: falta v82 (claves por empresa). No se cambió nada.';
  end if;
end $$;

create index if not exists meta_content_insights_canal_media_idx on meta_content_insights (channel, media_id);
create index if not exists content_features_fuente_media_idx      on content_features (source, channel, media_id);

do $$
declare c text;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.meta_content_insights'::regclass and contype = 'u'
             and pg_get_constraintdef(oid) = 'UNIQUE (channel, media_id)' loop
    execute format('alter table public.meta_content_insights drop constraint %I', c);
  end loop;
  for c in select conname from pg_constraint
           where conrelid = 'public.content_features'::regclass and contype = 'u'
             and pg_get_constraintdef(oid) = 'UNIQUE (source, channel, media_id)' loop
    execute format('alter table public.content_features drop constraint %I', c);
  end loop;
end $$;

commit;

select json_build_object(
  'meta_content_insights', (select json_agg(pg_get_constraintdef(oid) order by conname) from pg_constraint
                            where conrelid = 'public.meta_content_insights'::regclass and contype = 'u'),
  'content_features',      (select json_agg(pg_get_constraintdef(oid) order by conname) from pg_constraint
                            where conrelid = 'public.content_features'::regclass and contype = 'u'),
  'indices', (select json_agg(indexname order by indexname) from pg_indexes
              where indexname in ('meta_content_insights_canal_media_idx', 'content_features_fuente_media_idx'))
) as v83;
