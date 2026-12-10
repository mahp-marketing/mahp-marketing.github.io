-- ============================================================
-- MAHP — Esquema v66: hora de inicio en las fechas por tema
-- ============================================================
-- Pedido del PO (2026-12-09): en "Próximas fechas" se muestra la hora en
-- que se realiza cada fecha encontrada por tema (si una página la dice).
--   starts_time: hora local de la empresa (según su estado), ya convertida.
--   source_time_zone: zona horaria de la hora que dio la fuente.
--   hora_revisada: ya se buscó la hora (las fechas guardadas antes de v66
--   se revisan una sola vez con la acción completar_horas).
-- (v65 la usa otra línea de trabajo.)
-- ============================================================

alter table company_topic_events add column if not exists starts_time time;
alter table company_topic_events add column if not exists source_time_zone text
  check (source_time_zone is null or char_length(source_time_zone) <= 60);
alter table company_topic_events add column if not exists hora_revisada boolean not null default false;

select 'v66 ok' as resultado,
  (select count(*) from company_topic_events where not hora_revisada) as por_revisar;
