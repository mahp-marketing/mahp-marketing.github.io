-- ============================================================
-- MAHP — Esquema v51: quitar tendencias y títulos en español
-- ============================================================
-- Pedido (2026-12-03): en "🔥 Tendencias externas" aparecen publicaciones
-- que no tienen que ver con el negocio y en otros idiomas (hindi, árabe,
-- portugués, inglés), porque los hashtags de Instagram son mundiales.
--   1. hidden_at / hidden_by: el administrador o el director la quitan de
--      la lista de su empresa. Se oculta en vez de borrar: si se borrara,
--      la actualización diaria la volvería a traer mientras siga en el
--      hashtag. La limpieza de 45 días la borra después como a las demás.
--   2. title_es: traducción al español del título, hecha por la IA al
--      actualizar (Edge Function "tendencias", una vez por tendencia).
-- Solo la Edge Function escribe (service role); el navegador sigue sin
-- insert/update/delete en external_trends (v49). No cambia datos.
-- Requiere v49.
-- ============================================================

alter table external_trends add column if not exists hidden_at timestamptz;
alter table external_trends add column if not exists hidden_by uuid references profiles(id) on delete set null;
alter table external_trends add column if not exists title_es  text check (title_es is null or char_length(title_es) <= 600);

create index if not exists external_trends_visibles on external_trends (company_id, score desc) where hidden_at is null;

select json_build_object(
  'columnas', (select json_agg(column_name order by column_name) from information_schema.columns
               where table_name = 'external_trends' and column_name in ('hidden_at','hidden_by','title_es')),
  'escritura_navegador', (select has_table_privilege('authenticated', 'external_trends', 'UPDATE'))
);
