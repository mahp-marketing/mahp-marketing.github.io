-- ============================================================
-- Esquema v72: Hashtag Opportunities + Early Trend Detector (fase 1)
-- Pedido del PO (2026-12-13). Decisiones: Opportunity Score 35/30/20/15
-- (lo local suma dentro de la compatibilidad), panel con 4 bloques, feed
-- solo con resumen (fase 2) y análisis solo para el giro de la empresa.
--
--   1. hashtag_recommendations: velocidad de tendencia (crecimiento de
--      publicaciones + de interacciones), competencia 0–100 en 5 niveles y
--      marca de tendencia emergente con su confianza.
--   2. hashtag_emerging_alerts: historial de alertas del detector, una por
--      empresa, hashtag y semana. Solo la escribe la función hashtags
--      (service role); la empresa la lee.
-- Ejecutar completo, de una sola vez. Es idempotente.
-- ============================================================

-- 1. Recomendaciones: nuevos campos
alter table hashtag_recommendations drop constraint if exists hashtag_recommendations_competencia_check;
alter table hashtag_recommendations add constraint hashtag_recommendations_competencia_check
  check (competencia in ('Muy baja','Baja','Media','Alta','Extrema','Muy alta'));   -- 'Muy alta' = filas anteriores a v72

alter table hashtag_recommendations add column if not exists velocidad int check (velocidad between -99 and 999);
alter table hashtag_recommendations add column if not exists competencia_pts int check (competencia_pts between 0 and 100);
alter table hashtag_recommendations add column if not exists emergente boolean not null default false;
alter table hashtag_recommendations add column if not exists emergente_confianza text check (emergente_confianza in ('Baja','Media','Alta'));

-- 2. Alertas del Early Trend Detector
create table if not exists hashtag_emerging_alerts (
  id              bigint generated always as identity primary key,
  company_id      bigint not null references companies(id) on delete cascade,
  tag             text not null,
  semana          date not null,
  compatibilidad  int not null check (compatibilidad between 0 and 100),
  velocidad       int not null,
  competencia     text,
  competencia_pts int check (competencia_pts between 0 and 100),
  engagement      int check (engagement between 0 and 100),
  oportunidad     int check (oportunidad between 0 and 100),
  confianza       text not null check (confianza in ('Baja','Media','Alta')),
  detected_at     timestamptz not null default now(),
  unique (company_id, tag, semana)
);
create index if not exists hashtag_emerging_alerts_company on hashtag_emerging_alerts (company_id, semana desc);

alter table hashtag_emerging_alerts enable row level security;
drop policy if exists "hashtag_emerging_alerts_select" on hashtag_emerging_alerts;
create policy "hashtag_emerging_alerts_select" on hashtag_emerging_alerts for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
revoke all on hashtag_emerging_alerts from anon;
revoke insert, update, delete on hashtag_emerging_alerts from authenticated;
grant select on hashtag_emerging_alerts to authenticated;

-- Verificación
select 'v72 ok' as resultado,
  (select count(*) from information_schema.columns where table_name = 'hashtag_recommendations'
     and column_name in ('velocidad','competencia_pts','emergente','emergente_confianza')) as columnas_nuevas,
  (select relrowsecurity from pg_class where relname = 'hashtag_emerging_alerts') as rls_alertas;
