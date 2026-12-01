-- ============================================================
-- MAHP — Esquema v50: tendencias por hashtag de Instagram
-- ============================================================
-- Decisión del PO (2026-12-01): ver lo que está en tendencia por giro
-- usando la búsqueda oficial de hashtags de Instagram (ig_hashtag_search
-- + top_media). Requiere que Meta apruebe "Instagram Public Content
-- Access" para la app MAHP; mientras tanto, la fuente queda con el aviso
-- "Pendiente de aprobación de Meta". No se lee el buscador de Facebook,
-- Instagram ni TikTok de otra forma (scraping): lo prohíben sus términos.
-- Solo amplía los tipos de fuente; no cambia datos.
-- Requiere v49.
-- ============================================================

alter table trend_sources drop constraint if exists trend_sources_kind_check;
alter table trend_sources add constraint trend_sources_kind_check
  check (kind in ('youtube_busqueda','instagram_cuenta','instagram_hashtag'));

select json_build_object('tipos', (select pg_get_constraintdef(oid) from pg_constraint where conname = 'trend_sources_kind_check'));
