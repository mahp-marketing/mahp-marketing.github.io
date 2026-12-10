-- ============================================================
-- MAHP — Esquema v67: Motor de Oportunidades IA — modelo de datos
-- ============================================================
-- RFC-004 Fase 2 (decisiones del PO 2026-12-09: capa sobre Predictivo,
-- publicación = calendario + aprobación, score = prioridad explicada,
-- búsqueda de texto en Postgres, ajustes de pesos aprobados por persona).
--
-- Reutiliza (no duplica):
--   calendar_events / company_topic_events  → origen de las fechas
--   event_industry_relevance (v64)          → relevancia por giro
--   content_generations (v65)               → prompts históricos (+ fts, + resultado)
--   content_assets (v65)                    → referencias visuales (+ purpose)
--   actividades                             → "programar" = actividad en el calendario
--
-- Nuevo:
--   opportunities              aggregate root: una oportunidad por (empresa, evento)
--   opportunity_scores         cada cálculo del score (factores, pesos, razones, versión)
--   opportunity_analyses       contexto que se usó para analizar (campañas, prompts, referencias)
--   opportunity_formulas       fórmula configurable; los ajustes los aprueba una persona (ADR-015)
--   opportunity_proposals      propuesta por formato (facebook, instagram, story, reel, imagen_ia)
--   proposal_assets            archivos ligados a una propuesta (referencias usadas / resultado)
--   opportunity_recommendations Top 3 del día
--   opportunity_jobs           cola de eventos de dominio (8 disparadores) — ADR-008
--   media_analyses             análisis visual estructurado de una referencia
--   generation_outcomes        resultado real de un prompt histórico (para rankearlo)
-- Escritura: solo la Edge Function (service role). El navegador lee con RLS.
-- ============================================================

-- 1. Fórmula configurable (global con company_id null, o por empresa)
create table if not exists opportunity_formulas (
  id           bigint generated always as identity primary key,
  company_id   bigint references companies(id) on delete cascade,
  version      int not null check (version >= 1),
  weights      jsonb not null check (jsonb_typeof(weights) = 'object'),
  status       text not null default 'propuesta' check (status in ('activa','propuesta','rechazada','retirada')),
  proposed_by  text not null default 'persona' check (proposed_by in ('persona','sistema')),
  evidence     jsonb not null default '{}',       -- por qué se propone el ajuste (Fase 12)
  approved_by  uuid references profiles(id) on delete set null,
  approved_at  timestamptz,
  created_at   timestamptz not null default now()
);
create unique index if not exists opportunity_formulas_version on opportunity_formulas (coalesce(company_id, 0), version);
-- Una sola fórmula activa por ámbito.
create unique index if not exists opportunity_formulas_una_activa on opportunity_formulas (coalesce(company_id, 0)) where status = 'activa';

-- 2. Oportunidad (aggregate root)
create table if not exists opportunities (
  id                 bigint generated always as identity primary key,
  company_id         bigint not null references companies(id) on delete cascade,
  event_key          text not null check (char_length(event_key) between 3 and 120),  -- 'cal:12', 'tema:40', 'grupo:<hash>'
  calendar_event_id  bigint references calendar_events(id) on delete set null,
  topic_event_id     bigint references company_topic_events(id) on delete set null,
  title              text not null check (char_length(title) between 3 and 160),
  category           text not null check (category in ('deportes','festividades','temporadas_comerciales','dias_internacionales',
                                                         'tendencias','eventos_locales','eventos_nacionales','eventos_mundiales')),
  opportunity_type   text not null default 'contenido' check (opportunity_type in ('contenido','promocion','campana','engagement')),
  starts_on          date not null,
  ends_on            date not null,
  starts_time        time,
  alcance            text not null default 'nacional' check (alcance in ('local','nacional','mundial')),
  status             text not null default 'detectada' check (status in ('detectada','puntuada','generando','propuestas_listas',
                                                                         'guardada','aprobada','programada','publicada','descartada','vencida')),
  score              int check (score between 0 and 100),
  score_id           bigint,                  -- último cálculo (FK abajo)
  campaign_id        bigint references campaigns(id) on delete set null,   -- campaña activa más afín
  group_key          text,                    -- eventos similares agrupados
  detected_by        text not null default 'cron' check (detected_by in ('fecha_nueva','fecha_proxima','campana_creada','campana_actualizada',
                                                                           'imagen_inspiracion','video_inspiracion','generar_ideas','contenido_publicado','cron')),
  generation_error   text check (char_length(generation_error) <= 300),
  decided_by         uuid references profiles(id) on delete set null,
  decided_at         timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (ends_on >= starts_on),
  check (calendar_event_id is null or topic_event_id is null),
  unique (company_id, event_key)
);
create index if not exists opportunities_empresa_estado on opportunities (company_id, status, starts_on);
create index if not exists opportunities_empresa_score on opportunities (company_id, score desc nulls last);

-- 3. Score (cada cálculo; el último se refleja en opportunities.score)
create table if not exists opportunity_scores (
  id              bigint generated always as identity primary key,
  opportunity_id  bigint not null references opportunities(id) on delete cascade,
  company_id      bigint not null references companies(id) on delete cascade,
  formula_id      bigint references opportunity_formulas(id) on delete set null,
  formula_version int not null,
  score           int not null check (score between 0 and 100),
  factors         jsonb not null,          -- {factor: {valor 0-100|null, peso, aporte, evidencia}}
  reasons         jsonb not null default '[]',
  missing         text[] not null default '{}',   -- factores sin datos (no se inventan: RFC-004 R2)
  created_at      timestamptz not null default now()
);
create index if not exists opportunity_scores_opp on opportunity_scores (opportunity_id, created_at desc);
alter table opportunities add constraint opportunities_score_fk foreign key (score_id) references opportunity_scores(id) on delete set null;

-- 4. Análisis (contexto usado)
create table if not exists opportunity_analyses (
  id              bigint generated always as identity primary key,
  opportunity_id  bigint not null references opportunities(id) on delete cascade,
  company_id      bigint not null references companies(id) on delete cascade,
  context         jsonb not null default '{}',   -- ids de campañas, prompts, referencias, tendencias consideradas
  insights        jsonb not null default '{}',   -- ángulo, mensajes clave, riesgos
  ai_usage_id     bigint references ai_usage(id) on delete set null,
  created_at      timestamptz not null default now()
);
create index if not exists opportunity_analyses_opp on opportunity_analyses (opportunity_id, created_at desc);

-- 5. Propuestas por formato
create table if not exists opportunity_proposals (
  id              bigint generated always as identity primary key,
  opportunity_id  bigint not null references opportunities(id) on delete cascade,
  company_id      bigint not null references companies(id) on delete cascade,
  format          text not null check (format in ('facebook','instagram','story','reel','imagen_ia')),
  version         int not null default 1 check (version >= 1),
  content         jsonb not null,
  rank_score      int check (rank_score between 0 and 100),
  status          text not null default 'borrador' check (status in ('borrador','aprobada','rechazada','programada','publicada')),
  generation_id   bigint references content_generations(id) on delete set null,
  activity_id     bigint references actividades(id) on delete set null,
  scheduled_for   timestamptz,
  feedback        text check (char_length(feedback) <= 500),
  decided_by      uuid references profiles(id) on delete set null,
  decided_at      timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (opportunity_id, format, version)
);
create index if not exists opportunity_proposals_empresa on opportunity_proposals (company_id, status, created_at desc);

-- 6. Archivos de una propuesta
create table if not exists proposal_assets (
  proposal_id  bigint not null references opportunity_proposals(id) on delete cascade,
  asset_id     bigint not null references content_assets(id) on delete cascade,
  company_id   bigint not null references companies(id) on delete cascade,
  role         text not null check (role in ('referencia','resultado')),
  created_at   timestamptz not null default now(),
  primary key (proposal_id, asset_id, role)
);

-- 7. Top 3 del día
create table if not exists opportunity_recommendations (
  id              bigint generated always as identity primary key,
  company_id      bigint not null references companies(id) on delete cascade,
  run_date        date not null,
  rank            int not null check (rank between 1 and 3),
  opportunity_id  bigint not null references opportunities(id) on delete cascade,
  score           int not null check (score between 0 and 100),
  reason          text not null check (char_length(reason) <= 500),
  created_at      timestamptz not null default now(),
  unique (company_id, run_date, rank)
);

-- 8. Cola de eventos de dominio (los 8 disparadores del RFC-004 §5)
create table if not exists opportunity_jobs (
  id           bigint generated always as identity primary key,
  company_id   bigint not null references companies(id) on delete cascade,
  kind         text not null check (kind in ('fecha_nueva','fecha_proxima','campana_creada','campana_actualizada',
                                             'imagen_inspiracion','video_inspiracion','generar_ideas','contenido_publicado')),
  payload      jsonb not null default '{}',
  dedupe_key   text not null check (char_length(dedupe_key) between 3 and 160),
  status       text not null default 'pendiente' check (status in ('pendiente','procesando','hecho','error','descartado')),
  attempts     int not null default 0 check (attempts between 0 and 10),
  run_after    timestamptz not null default now(),
  last_error   text check (char_length(last_error) <= 500),
  created_at   timestamptz not null default now(),
  started_at   timestamptz,
  finished_at  timestamptz
);
-- Deduplicación: un solo trabajo vivo por (empresa, clave).
create unique index if not exists opportunity_jobs_vivo on opportunity_jobs (company_id, dedupe_key) where status in ('pendiente','procesando');
create index if not exists opportunity_jobs_cola on opportunity_jobs (status, run_after) where status = 'pendiente';

-- 9. Análisis visual estructurado de una referencia (Fase 6)
create table if not exists media_analyses (
  id                 bigint generated always as identity primary key,
  asset_id           bigint not null references content_assets(id) on delete cascade,
  company_id         bigint not null references companies(id) on delete cascade,
  asset_version      int not null default 1,
  visual_style       text check (char_length(visual_style) <= 300),
  design_patterns    text[] not null default '{}',
  colors             text[] not null default '{}',
  composition        text check (char_length(composition) <= 300),
  lighting           text check (char_length(lighting) <= 200),
  typography         text check (char_length(typography) <= 200),
  mood               text check (char_length(mood) <= 200),
  rhythm             text check (char_length(rhythm) <= 200),
  detail_level       text check (detail_level in ('bajo','medio','alto')),
  creative_focus     text check (char_length(creative_focus) <= 300),
  branding_elements  text[] not null default '{}',
  frames_analyzed    int not null default 1 check (frames_analyzed between 1 and 10),
  ai_usage_id        bigint references ai_usage(id) on delete set null,
  created_at         timestamptz not null default now(),
  unique (asset_id, asset_version)
);

-- 10. Resultado real de un prompt histórico (Fase 5: ranking por rendimiento)
create table if not exists generation_outcomes (
  generation_id  bigint primary key references content_generations(id) on delete cascade,
  company_id     bigint not null references companies(id) on delete cascade,
  channel        text check (channel in ('facebook','instagram')),
  media_id       text,
  metrics        jsonb not null default '{}',   -- reach, likes, comments, shares, saved, clicks…
  indice         int check (indice between 0 and 100),   -- mismo índice de Contenido maestro
  match_method   text check (match_method in ('auto','manual')),
  evaluated_at   timestamptz,
  created_at     timestamptz not null default now()
);

-- 11. Columnas nuevas en tablas existentes
-- Referencias de inspiración dentro de la biblioteca de Contenido IA.
alter table content_assets add column if not exists purpose text not null default 'material'
  check (purpose in ('material','inspiracion'));
grant update (purpose) on content_assets to authenticated;
create index if not exists content_assets_inspiracion on content_assets (company_id) where purpose = 'inspiracion' and deleted_at is null;
-- Prompts históricos: ligados a la oportunidad y buscables por texto (decisión 4a).
alter table content_generations add column if not exists opportunity_id bigint references opportunities(id) on delete set null;
alter table content_generations add column if not exists fts tsvector generated always as (
  setweight(to_tsvector('spanish', f_unaccent(coalesce(output->>'titulo', ''))), 'A') ||
  setweight(to_tsvector('spanish', f_unaccent(coalesce(inputs->>'tema', ''))), 'A') ||
  setweight(to_tsvector('spanish', f_unaccent(coalesce(output->>'resumen', ''))), 'B')) stored;
create index if not exists content_generations_fts on content_generations using gin (fts);

-- 12. RLS: lee la empresa (y super_admin); escribe solo la función.
do $$
declare t text;
begin
  foreach t in array array['opportunities','opportunity_scores','opportunity_analyses','opportunity_proposals','proposal_assets',
                           'opportunity_recommendations','media_analyses','generation_outcomes'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I on %I', t || '_select', t);
    execute format('create policy %I on %I for select to authenticated using (my_role() = ''super_admin'' or company_id = my_company_id())', t || '_select', t);
    execute format('revoke insert, update, delete on %I from authenticated, anon', t);
  end loop;
end $$;
-- Fórmulas: la empresa ve la global y la suya; solo la función escribe (aprobación por acción explícita).
alter table opportunity_formulas enable row level security;
create policy "opportunity_formulas_select" on opportunity_formulas for select to authenticated
  using (company_id is null or my_role() = 'super_admin' or company_id = my_company_id());
revoke insert, update, delete on opportunity_formulas from authenticated, anon;
-- Cola: solo service role.
alter table opportunity_jobs enable row level security;
revoke all on opportunity_jobs from authenticated, anon;

-- 13. Fórmula global inicial (pesos de RFC-004 Fase 4; se pueden ajustar con aprobación).
insert into opportunity_formulas (company_id, version, weights, status, proposed_by, approved_at)
select null, 1, '{
  "afinidad_marca": 0.20, "afinidad_campanas": 0.15, "rendimiento_historico": 0.15, "estacionalidad": 0.15,
  "tendencia": 0.10, "engagement": 0.10, "conversion": 0.05, "campanas_similares": 0.05, "interaccion_eventos": 0.05
}'::jsonb, 'activa', 'persona', now()
where not exists (select 1 from opportunity_formulas where company_id is null);

select json_build_object(
  'tablas', (select json_agg(relname order by relname) from pg_class
             where relname in ('opportunities','opportunity_scores','opportunity_analyses','opportunity_formulas','opportunity_proposals',
                               'proposal_assets','opportunity_recommendations','opportunity_jobs','media_analyses','generation_outcomes') and relrowsecurity),
  'formula', (select weights from opportunity_formulas where company_id is null and status = 'activa'),
  'columnas', (select json_agg(table_name || '.' || column_name) from information_schema.columns
               where (table_name, column_name) in (('content_assets','purpose'),('content_generations','opportunity_id'),('content_generations','fts')))
);
