-- ============================================================
-- MAHP — Esquema v59: Hashtag Opportunities (RFC-003 §8)
-- ============================================================
-- Pedido del PO (2026-12-08): no recomendar solo los hashtags más grandes,
-- sino las mejores oportunidades (compatibles, creciendo, con buen
-- engagement y competencia moderada). Decisiones: "Alta Conversión" se
-- llama "Alto rendimiento comprobado" (no se miden ventas) y la vista va
-- como selector Recomendados | Oportunidades en el panel actual.
--   1. hashtag_metrics / _history: p25_interacciones (barrera de entrada a
--      las destacadas), mediana_recientes (interacciones típicas de una
--      publicación reciente) y recientes_n.
--   2. hashtag_recommendations: grupo 'micronicho'; oportunidad,
--      competencia (estimada), engagement_reciente, etiqueta,
--      prob_crecimiento, confianza, semanas_historia.
--   3. hashtag_growth_predictions: una predicción por hashtag y semana
--      (dato público, compartido); el cron la cierra al pasar 30 días.
-- Requiere v57.
-- ============================================================

alter table hashtag_metrics add column if not exists p25_interacciones numeric;
alter table hashtag_metrics add column if not exists mediana_recientes numeric;
alter table hashtag_metrics add column if not exists recientes_n int not null default 0;

alter table hashtag_metrics_history add column if not exists p25_interacciones numeric;
alter table hashtag_metrics_history add column if not exists mediana_recientes numeric;

alter table hashtag_recommendations drop constraint if exists hashtag_recommendations_grupo_check;
alter table hashtag_recommendations add constraint hashtag_recommendations_grupo_check
  check (grupo in ('industria','micronicho','complementarios','tendencias','estacionales','geograficos','emergentes'));
alter table hashtag_recommendations add column if not exists oportunidad int check (oportunidad between 0 and 100);
alter table hashtag_recommendations add column if not exists competencia text check (competencia in ('Baja','Media','Alta','Muy alta'));
alter table hashtag_recommendations add column if not exists engagement_reciente int check (engagement_reciente between 0 and 100);
alter table hashtag_recommendations add column if not exists etiqueta text
  check (etiqueta in ('rendimiento','emergente','acelerada','constante','saturado','sobreutilizado'));
alter table hashtag_recommendations add column if not exists prob_crecimiento int check (prob_crecimiento between 0 and 100);
alter table hashtag_recommendations add column if not exists confianza text check (confianza in ('Baja','Media','Alta'));
alter table hashtag_recommendations add column if not exists semanas_historia int;

create table if not exists hashtag_growth_predictions (
  tag            text not null,
  semana         date not null,                 -- lunes de la semana en que se predijo
  prob           int not null check (prob between 0 and 100),
  confianza      text not null check (confianza in ('Baja','Media','Alta')),
  semanas        int not null,                  -- semanas de historia usadas
  base_mediana   numeric not null,
  horizonte      date not null,                 -- fecha en que se evalúa (30 días)
  actual_mediana numeric,
  crecio         boolean,
  resolved_at    timestamptz,
  created_at     timestamptz not null default now(),
  primary key (tag, semana)
);
create index if not exists hashtag_growth_predictions_abiertas on hashtag_growth_predictions (horizonte) where resolved_at is null;
alter table hashtag_growth_predictions enable row level security;   -- sin políticas: solo la función
revoke all on hashtag_growth_predictions from anon, authenticated;

select json_build_object(
  'metrics', (select count(*) from information_schema.columns where table_name in ('hashtag_metrics','hashtag_metrics_history')
              and column_name in ('p25_interacciones','mediana_recientes','recientes_n')),
  'recomendaciones', (select count(*) from information_schema.columns where table_name = 'hashtag_recommendations'
              and column_name in ('oportunidad','competencia','engagement_reciente','etiqueta','prob_crecimiento','confianza','semanas_historia')),
  'grupo', (select pg_get_constraintdef(oid) like '%micronicho%' from pg_constraint where conname = 'hashtag_recommendations_grupo_check'),
  'predicciones', (select count(*) from information_schema.tables where table_name = 'hashtag_growth_predictions')
);
