-- ============================================================
-- Esquema v82: claves por empresa para piezas de Meta y etiquetas
-- (paso A de 2, solo agrega)
-- Performance Intelligence Engine, Fase 0 (RFC-008, PO 2026-12-23).
--
-- meta_content_insights es única por (channel, media_id) y
-- content_features por (source, channel, media_id): ninguna incluye la
-- empresa. Si una página pasara de una empresa a otra, el siguiente
-- upsert le reasignaría a la nueva el historial de la anterior.
--
-- Este paso SOLO AGREGA las claves con company_id y CONSERVA las
-- viejas. Así funcionan igual el código actual (onConflict viejo) y
-- el nuevo (onConflict con company_id). Mientras convivan, una pieza
-- repetida entre empresas hace fallar el guardado en vez de
-- reasignarla. Las viejas se quitan en v83.
--
-- No inserta, modifica ni borra filas. Idempotente. Se detiene sin
-- cambiar nada si encuentra repetidos con la clave nueva.
-- Reversión: supabase_schema_v82_revertir.sql
-- ============================================================
begin;

-- 0. Verificación previa
do $$
begin
  if exists (select 1 from meta_content_insights
             group by company_id, channel, media_id having count(*) > 1) then
    raise exception 'v82: hay piezas repetidas por (company_id, channel, media_id). No se aplicó nada.';
  end if;
  if exists (select 1 from content_features
             group by company_id, source, channel, media_id having count(*) > 1) then
    raise exception 'v82: hay etiquetas repetidas por (company_id, source, channel, media_id). No se aplicó nada.';
  end if;
end $$;

-- 1. Claves nuevas (las viejas se conservan)
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'meta_content_insights_empresa_media_key') then
    alter table meta_content_insights
      add constraint meta_content_insights_empresa_media_key unique (company_id, channel, media_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'content_features_empresa_media_key') then
    alter table content_features
      add constraint content_features_empresa_media_key unique (company_id, source, channel, media_id);
  end if;
end $$;

commit;

-- Comprobación: deben verse las dos claves de cada tabla.
select json_build_object(
  'meta_content_insights', (select json_agg(pg_get_constraintdef(oid) order by conname) from pg_constraint
                            where conrelid = 'public.meta_content_insights'::regclass and contype = 'u'),
  'content_features',      (select json_agg(pg_get_constraintdef(oid) order by conname) from pg_constraint
                            where conrelid = 'public.content_features'::regclass and contype = 'u')
) as v82;
