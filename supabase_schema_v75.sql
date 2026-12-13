-- ============================================================
-- Esquema v75: motor predictivo de hashtags a 7, 30 y 90 días
-- (Hashtag Opportunities, fase 3; PO 2026-12-13).
--   1. hashtag_growth_predictions guarda una predicción por hashtag, semana
--      y horizonte (antes solo 30 días) para medir la precisión de cada uno.
--   2. hashtag_recommendations: probabilidad y confianza a 7 y 90 días
--      (la de 30 sigue en prob_crecimiento / confianza).
-- 90 días se calcula solo con 12 semanas o más de historia.
-- Ejecutar completo, de una sola vez. Es idempotente.
-- ============================================================

alter table hashtag_growth_predictions add column if not exists horizonte_dias int not null default 30;
alter table hashtag_growth_predictions drop constraint if exists hashtag_growth_predictions_horizonte_dias_check;
alter table hashtag_growth_predictions add constraint hashtag_growth_predictions_horizonte_dias_check check (horizonte_dias in (7, 30, 90));
alter table hashtag_growth_predictions drop constraint if exists hashtag_growth_predictions_pkey;
alter table hashtag_growth_predictions add primary key (tag, semana, horizonte_dias);

alter table hashtag_recommendations add column if not exists prob_7d int check (prob_7d between 0 and 100);
alter table hashtag_recommendations add column if not exists confianza_7d text check (confianza_7d in ('Baja','Media','Alta'));
alter table hashtag_recommendations add column if not exists prob_90d int check (prob_90d between 0 and 100);
alter table hashtag_recommendations add column if not exists confianza_90d text check (confianza_90d in ('Baja','Media','Alta'));

select 'v75 ok' as resultado,
  (select string_agg(a.attname, ',' order by a.attnum) from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
     where i.indrelid = 'hashtag_growth_predictions'::regclass and i.indisprimary) as llave,
  (select count(*) from information_schema.columns where table_name = 'hashtag_recommendations'
     and column_name in ('prob_7d','confianza_7d','prob_90d','confianza_90d')) as columnas;
