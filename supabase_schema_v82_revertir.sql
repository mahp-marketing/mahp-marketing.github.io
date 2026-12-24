-- ============================================================
-- Reversión de v82: quita las claves por empresa.
-- ORDEN OBLIGATORIO antes de ejecutar esto:
--   1. Si v83 está aplicada, revertir v83 primero (este script se
--      detiene si faltan las claves viejas).
--   2. Volver a desplegar meta-insights y predictivo en su versión
--      anterior a v82 (usan onConflict sin company_id). Si no, el código
--      nuevo deja de poder guardar.
-- No inserta, modifica ni borra filas. Idempotente.
-- ============================================================
begin;

do $$
begin
  if not exists (select 1 from pg_constraint
                 where conrelid = 'public.meta_content_insights'::regclass and contype = 'u'
                   and pg_get_constraintdef(oid) = 'UNIQUE (channel, media_id)')
     or not exists (select 1 from pg_constraint
                 where conrelid = 'public.content_features'::regclass and contype = 'u'
                   and pg_get_constraintdef(oid) = 'UNIQUE (source, channel, media_id)') then
    raise exception 'Revertir v82: faltan las claves viejas (v83 sigue aplicada). Revierte v83 primero. No se cambió nada.';
  end if;
end $$;

alter table meta_content_insights drop constraint if exists meta_content_insights_empresa_media_key;
alter table content_features      drop constraint if exists content_features_empresa_media_key;

commit;

select json_build_object(
  'meta_content_insights', (select json_agg(pg_get_constraintdef(oid) order by conname) from pg_constraint
                            where conrelid = 'public.meta_content_insights'::regclass and contype = 'u'),
  'content_features',      (select json_agg(pg_get_constraintdef(oid) order by conname) from pg_constraint
                            where conrelid = 'public.content_features'::regclass and contype = 'u')
) as v82_revertida;
