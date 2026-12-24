-- ============================================================
-- Reversión de v83: vuelve a crear las claves globales viejas.
-- Solo es posible si NINGUNA pieza o etiqueta se repite entre empresas.
-- Si se repite alguna, se detiene, lista hasta 20 casos (solo red e
-- identificador de Meta, sin contenido) y NO borra nada: hay que decidir
-- a mano qué fila conservar.
-- No inserta, modifica ni borra filas. Idempotente.
-- ============================================================
begin;

do $$
declare lista text;
begin
  select string_agg(format('%s/%s: empresas %s', channel, media_id, empresas), '; ')
    into lista
    from (select channel, media_id, string_agg(company_id::text, ',' order by company_id) as empresas
            from meta_content_insights group by channel, media_id having count(*) > 1
           order by channel, media_id limit 20) x;
  if lista is not null then
    raise exception 'Revertir v83: hay piezas en más de una empresa (%). No se cambió nada.', lista;
  end if;
  select string_agg(format('%s/%s/%s: empresas %s', source, channel, media_id, empresas), '; ')
    into lista
    from (select source, channel, media_id, string_agg(company_id::text, ',' order by company_id) as empresas
            from content_features group by source, channel, media_id having count(*) > 1
           order by source, channel, media_id limit 20) x;
  if lista is not null then
    raise exception 'Revertir v83: hay etiquetas en más de una empresa (%). No se cambió nada.', lista;
  end if;
end $$;

do $$
begin
  if not exists (select 1 from pg_constraint
                 where conrelid = 'public.meta_content_insights'::regclass and contype = 'u'
                   and pg_get_constraintdef(oid) = 'UNIQUE (channel, media_id)') then
    alter table meta_content_insights
      add constraint meta_content_insights_channel_media_id_key unique (channel, media_id);
  end if;
  if not exists (select 1 from pg_constraint
                 where conrelid = 'public.content_features'::regclass and contype = 'u'
                   and pg_get_constraintdef(oid) = 'UNIQUE (source, channel, media_id)') then
    alter table content_features
      add constraint content_features_source_channel_media_id_key unique (source, channel, media_id);
  end if;
end $$;

drop index if exists meta_content_insights_canal_media_idx;
drop index if exists content_features_fuente_media_idx;

commit;

select json_build_object(
  'meta_content_insights', (select json_agg(pg_get_constraintdef(oid) order by conname) from pg_constraint
                            where conrelid = 'public.meta_content_insights'::regclass and contype = 'u'),
  'content_features',      (select json_agg(pg_get_constraintdef(oid) order by conname) from pg_constraint
                            where conrelid = 'public.content_features'::regclass and contype = 'u')
) as v83_revertida;
