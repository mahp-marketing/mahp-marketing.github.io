-- ============================================================
-- MAHP — Esquema v56: hasta 20 fuentes de tendencias por empresa
-- ============================================================
-- Pedido del PO (2026-12-08): seguir al menos 20 fuentes.
--   * Máximo 20 fuentes por empresa (antes 8, v49).
--   * De ellas, máximo 5 búsquedas de YouTube: cada búsqueda gasta 100
--     unidades de la cuota diaria de 10 000 que comparte toda la plataforma.
--   * Los hashtags siguen sujetos al límite de Meta (30 distintos por
--     cuenta de Instagram en 7 días); se explica en la pantalla.
-- Requiere v49.
-- ============================================================

create or replace function trend_sources_limite() returns trigger language plpgsql as $$
begin
  if (select count(*) from trend_sources where company_id = new.company_id) >= 20 then
    raise exception 'Máximo 20 fuentes de tendencias por empresa';
  end if;
  if new.kind = 'youtube_busqueda'
     and (select count(*) from trend_sources where company_id = new.company_id and kind = 'youtube_busqueda') >= 5 then
    raise exception 'Máximo 5 búsquedas de YouTube por empresa';
  end if;
  return new;
end $$;

select json_build_object(
  'limite', (select prosrc like '%>= 20%' from pg_proc where proname = 'trend_sources_limite'),
  'trigger', (select count(*) from pg_trigger where tgname = 'trend_sources_limite')
);
