-- ============================================================
-- MAHP — Esquema v64: fechas automáticas filtradas por giro
-- ============================================================
-- Pedido del PO (2026-12-09): las fechas automáticas de "Próximas fechas"
-- (calendario nacional y de la ciudad) se filtran por el giro del negocio.
--   event_industry_relevance: la IA califica cada fecha UNA vez por giro
--   (alta / media / baja + por qué) y se reutiliza para todas las empresas
--   de ese giro. La clave del giro es el del catálogo, o "otro:<texto>"
--   cuando la empresa escribió su categoría.
--   Las de relevancia baja no se borran: la pantalla las agrupa en
--   "no aplican a tu giro". Solo la función predictivo la usa.
-- ============================================================

create table if not exists event_industry_relevance (
  event_id    bigint not null references calendar_events(id) on delete cascade,
  giro        text not null check (char_length(giro) between 2 and 80),
  relevancia  text not null check (relevancia in ('alta','media','baja')),
  reason      text check (reason is null or char_length(reason) <= 300),
  created_at  timestamptz not null default now(),
  primary key (event_id, giro)
);
alter table event_industry_relevance enable row level security;
-- Sin políticas: solo la función (service role); la pantalla lo recibe en el resumen de la corrida.
revoke all on event_industry_relevance from anon, authenticated;

select 'v64 ok' as resultado, (select count(*) from event_industry_relevance) as calificaciones;
