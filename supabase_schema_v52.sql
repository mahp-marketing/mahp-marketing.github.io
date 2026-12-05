-- ============================================================
-- MAHP — Esquema v52: 🔮 Contenido Predictivo (fases 0 y 1)
-- ============================================================
-- Diseño: docs/RFC-002-CONTENIDO-PREDICTIVO.md (decisiones P1–P8
-- aprobadas por el PO el 2026-12-05).
--   1. companies.city / state + set_company_location() (solo admin).
--   2. calendar_events: calendario nacional curado (semilla) y eventos por
--      ciudad que encuentra la IA con búsqueda web (siempre con fuente).
--      company_event_hidden: eventos que una empresa oculta.
--   3. content_features: taxonomía de cada pieza (propia, de la red MAHP
--      o tendencia externa). Cada fila pertenece a la empresa dueña de la
--      pieza: otra empresa nunca la lee (la red se agrega en el servidor).
--   4. trend_snapshots: historia diaria de cada tendencia (aceleración).
--   5. predictive_runs / predictive_ideas: corrida diaria y sus ideas.
--      predictive_outcomes / predictive_model_params: aprendizaje (fase 2,
--      se crean ya para no migrar dos veces).
--   6. ai_usage.use_case admite 'predictivo'; ai_settle() acepta un costo
--      extra (búsquedas web, que no se cobran por token).
--   7. pg_cron: features cada hora, ideas diarias 11:30 y 11:50 UTC,
--      eventos por ciudad los sábados 12:00 UTC.
-- Solo la Edge Function "predictivo" escribe (service role), salvo
-- ocultar eventos (admin/director). Requiere v28, v29, v40, v47, v49, v51.
-- ============================================================

-- 1. Ubicación de la empresa
alter table companies add column if not exists city  text check (city is null or char_length(city) between 2 and 80);
alter table companies add column if not exists state text check (state is null or char_length(state) between 2 and 60);

create or replace function set_company_location(p_company_id bigint, p_city text, p_state text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (my_role() = 'super_admin' or (my_company_id() = p_company_id and my_role() = 'company_admin')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  update companies set city = nullif(initcap(trim(p_city)), ''), state = nullif(trim(p_state), '') where id = p_company_id;
end $$;
revoke execute on function set_company_location(bigint, text, text) from public, anon;
grant execute on function set_company_location(bigint, text, text) to authenticated;

-- 2. Eventos
create table calendar_events (
  id          bigint generated always as identity primary key,
  scope       text not null check (scope in ('nacional','ciudad')),
  city        text,
  state       text,
  title       text not null check (char_length(title) between 3 and 160),
  kind        text not null check (kind in ('festivo','temporada','comercial','escolar','deportivo','cultural','gastronomico','turistico','otro')),
  starts_on   date not null,
  ends_on     date not null,
  source_url  text check (source_url is null or source_url ~ '^https?://'),
  status      text not null default 'confirmado' check (status in ('confirmado','por_confirmar')),
  notes       text check (notes is null or char_length(notes) <= 400),
  created_at  timestamptz not null default now(),
  check (ends_on >= starts_on),
  check (scope = 'nacional' or (city is not null and state is not null and source_url is not null))
);
create unique index calendar_events_unico on calendar_events (scope, coalesce(lower(city), ''), coalesce(state, ''), lower(title), starts_on);
create index calendar_events_fechas on calendar_events (starts_on, ends_on);
alter table calendar_events enable row level security;
create policy "calendar_events_select" on calendar_events for select to authenticated
  using (
    my_role() = 'super_admin' or scope = 'nacional'
    or exists (select 1 from companies c where c.id = my_company_id()
               and lower(c.city) = lower(calendar_events.city) and c.state = calendar_events.state)
  );
revoke all on calendar_events from anon;
revoke insert, update, delete on calendar_events from authenticated;

create table company_event_hidden (
  company_id  bigint not null references companies(id) on delete cascade,
  event_id    bigint not null references calendar_events(id) on delete cascade,
  hidden_by   uuid references profiles(id) on delete set null default auth.uid(),
  hidden_at   timestamptz not null default now(),
  primary key (company_id, event_id)
);
alter table company_event_hidden enable row level security;
create policy "company_event_hidden_select" on company_event_hidden for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
create policy "company_event_hidden_write" on company_event_hidden for all to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')))
  with check (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke all on company_event_hidden from anon;

-- 3. Features de cada pieza
create table content_features (
  id           bigint generated always as identity primary key,
  company_id   bigint not null references companies(id) on delete cascade,
  source       text not null check (source in ('propia','red','externa')),
  channel      text not null,
  media_id     text not null,
  formato      text,
  tema         text,
  gancho       text,
  cta          text,
  tiene_promo  boolean,
  tiene_precio boolean,
  personas     boolean,
  tagged_at    timestamptz not null default now(),
  unique (source, channel, media_id)
);
create index content_features_empresa on content_features (company_id, source);
alter table content_features enable row level security;
create policy "content_features_select" on content_features for select to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and source <> 'red'));
revoke all on content_features from anon;
revoke insert, update, delete on content_features from authenticated;

-- 4. Historia de tendencias
create table trend_snapshots (
  trend_id  bigint not null references external_trends(id) on delete cascade,
  taken_on  date not null default current_date,
  per_day   numeric(14,1),
  score     int,
  metrics   jsonb not null default '{}',
  primary key (trend_id, taken_on)
);
alter table trend_snapshots enable row level security;
create policy "trend_snapshots_select" on trend_snapshots for select to authenticated
  using (exists (select 1 from external_trends t where t.id = trend_snapshots.trend_id
                 and (my_role() = 'super_admin' or t.company_id = my_company_id())));
revoke all on trend_snapshots from anon;
revoke insert, update, delete on trend_snapshots from authenticated;

-- 5. Corridas, ideas y aprendizaje
create table predictive_runs (
  id             bigint generated always as identity primary key,
  company_id     bigint not null references companies(id) on delete cascade,
  run_date       date not null default current_date,
  status         text not null default 'generando' check (status in ('generando','lista','fallida')),
  model_version  int not null default 1,
  weights        jsonb not null default '{}',
  missing        jsonb not null default '[]',   -- componentes sin datos
  summary        jsonb not null default '{}',   -- emergentes, alertas, score medio del top 5…
  error          text,
  cost_usd       numeric(10,6),
  duration_ms    int,
  created_by     uuid references profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  finished_at    timestamptz,
  unique (company_id, run_date)
);
alter table predictive_runs enable row level security;
create policy "predictive_runs_select" on predictive_runs for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
revoke all on predictive_runs from anon;
revoke insert, update, delete on predictive_runs from authenticated;

create table predictive_ideas (
  id           bigint generated always as identity primary key,
  run_id       bigint not null references predictive_runs(id) on delete cascade,
  company_id   bigint not null references companies(id) on delete cascade,
  rank         int not null check (rank between 1 and 40),
  title        text not null check (char_length(title) between 3 and 200),
  formato      text not null,
  red          text not null,
  tema         text,
  gancho       text,
  cta          text,
  dificultad   text check (dificultad in ('baja','media','alta')),
  apoyo        text,                               -- evento o tendencia en la que se apoya
  resumen      text,
  subscores    jsonb not null default '{}',
  score        int not null check (score between 0 and 100),
  confianza    text not null check (confianza in ('muy_alta','alta','media','experimental')),
  probs        jsonb not null default '{}',
  reasons      jsonb not null default '[]',
  exploracion  boolean not null default false,
  detail       jsonb,                              -- gancho, guion, texto en pantalla, copy, CTA, hashtags, objetivo
  status       text not null default 'nueva' check (status in ('nueva','descartada','publicar','publicada')),
  activity_id  bigint references actividades(id) on delete set null,
  decided_by   uuid references profiles(id) on delete set null,
  decided_at   timestamptz,
  created_at   timestamptz not null default now(),
  unique (run_id, rank)
);
create index predictive_ideas_empresa on predictive_ideas (company_id, created_at desc);
alter table predictive_ideas enable row level security;
create policy "predictive_ideas_select" on predictive_ideas for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
revoke all on predictive_ideas from anon;
revoke insert, update, delete on predictive_ideas from authenticated;

create table predictive_outcomes (
  id            bigint generated always as identity primary key,
  idea_id       bigint not null references predictive_ideas(id) on delete cascade,
  company_id    bigint not null references companies(id) on delete cascade,
  channel       text,
  media_id      text,
  match_method  text check (match_method in ('auto','manual')),
  indice_48h    int,
  indice_7d     int,
  precision_pct int,
  hits          jsonb not null default '{}',
  evaluated_at  timestamptz,
  created_at    timestamptz not null default now(),
  unique (idea_id)
);
alter table predictive_outcomes enable row level security;
create policy "predictive_outcomes_select" on predictive_outcomes for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
revoke all on predictive_outcomes from anon;
revoke insert, update, delete on predictive_outcomes from authenticated;

create table predictive_model_params (
  id          bigint generated always as identity primary key,
  company_id  bigint not null references companies(id) on delete cascade,
  version     int not null,
  weights     jsonb not null,
  params      jsonb not null default '{}',
  metrics     jsonb not null default '{}',
  created_at  timestamptz not null default now(),
  unique (company_id, version)
);
alter table predictive_model_params enable row level security;
create policy "predictive_model_params_select" on predictive_model_params for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
revoke all on predictive_model_params from anon;
revoke insert, update, delete on predictive_model_params from authenticated;

-- 6. Uso de IA: caso 'predictivo' y costo extra (búsqueda web)
alter table ai_usage drop constraint if exists ai_usage_use_case_check;
alter table ai_usage add constraint ai_usage_use_case_check
  check (use_case in ('social_respuesta','playground','calendario','aprendizaje','campanas','contenido','inspiracion','predictivo'));

drop function if exists ai_settle(bigint, int, int, int, text, text);
create or replace function ai_settle(
  p_usage_id bigint, p_input_tokens int, p_output_tokens int, p_latency_ms int,
  p_status text, p_error_kind text default null, p_extra_cost_usd numeric default 0
)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('liquidada','fallida') then
    raise exception 'estado inválido: %', p_status;
  end if;
  if coalesce(p_extra_cost_usd, 0) < 0 then
    raise exception 'costo extra inválido';
  end if;
  update ai_usage u
     set status        = p_status,
         input_tokens  = p_input_tokens,
         output_tokens = p_output_tokens,
         latency_ms    = p_latency_ms,
         error_kind    = p_error_kind,
         cost_usd      = round((p_input_tokens * m.price_input_per_mtok
                                + p_output_tokens * m.price_output_per_mtok) / 1000000.0
                               + coalesce(p_extra_cost_usd, 0), 6),
         settled_at    = now()
    from ai_models m
   where u.id = p_usage_id and m.model_id = u.model_id
     and u.status in ('reservada','liberada');
end $$;
revoke execute on function ai_settle(bigint, int, int, int, text, text, numeric) from public, anon, authenticated;
grant execute on function ai_settle(bigint, int, int, int, text, text, numeric) to service_role;

-- 7. Calendario nacional (semilla curada; diciembre 2026 – diciembre 2027).
-- Fechas móviles calculadas: primer lunes de febrero (1 feb 2027), tercer
-- lunes de marzo (15 mar), Pascua 28 mar 2027 (Cuaresma desde el 10 feb),
-- tercer domingo de junio (20 jun), tercer lunes de noviembre (15 nov).
-- El Buen Fin se confirma cada año: queda "por confirmar".
insert into calendar_events (scope, title, kind, starts_on, ends_on, status) values
  ('nacional', 'Día de la Virgen de Guadalupe', 'festivo', '2026-12-12', '2026-12-12', 'confirmado'),
  ('nacional', 'Posadas navideñas', 'temporada', '2026-12-16', '2026-12-24', 'confirmado'),
  ('nacional', 'Nochebuena y Navidad', 'festivo', '2026-12-24', '2026-12-25', 'confirmado'),
  ('nacional', 'Fin de año', 'festivo', '2026-12-31', '2026-12-31', 'confirmado'),
  ('nacional', 'Año Nuevo', 'festivo', '2027-01-01', '2027-01-01', 'confirmado'),
  ('nacional', 'Día de Reyes (rosca)', 'gastronomico', '2027-01-06', '2027-01-06', 'confirmado'),
  ('nacional', 'Puente del Día de la Constitución', 'festivo', '2027-01-30', '2027-02-01', 'confirmado'),
  ('nacional', 'Día de la Candelaria (tamales)', 'gastronomico', '2027-02-02', '2027-02-02', 'confirmado'),
  ('nacional', 'Cuaresma (temporada de mariscos y pescado)', 'gastronomico', '2027-02-10', '2027-03-27', 'confirmado'),
  ('nacional', 'Día del Amor y la Amistad', 'comercial', '2027-02-14', '2027-02-14', 'confirmado'),
  ('nacional', 'Puente del natalicio de Benito Juárez', 'festivo', '2027-03-13', '2027-03-15', 'confirmado'),
  ('nacional', 'Semana Santa', 'temporada', '2027-03-21', '2027-03-28', 'confirmado'),
  ('nacional', 'Día del Niño', 'comercial', '2027-04-30', '2027-04-30', 'confirmado'),
  ('nacional', 'Día del Trabajo', 'festivo', '2027-05-01', '2027-05-01', 'confirmado'),
  ('nacional', 'Día de las Madres', 'comercial', '2027-05-10', '2027-05-10', 'confirmado'),
  ('nacional', 'Día del Maestro', 'comercial', '2027-05-15', '2027-05-15', 'confirmado'),
  ('nacional', 'Día del Padre', 'comercial', '2027-06-20', '2027-06-20', 'confirmado'),
  ('nacional', 'Fiestas Patrias (Noche Mexicana e Independencia)', 'festivo', '2027-09-15', '2027-09-16', 'confirmado'),
  ('nacional', 'Día de Muertos', 'festivo', '2027-11-01', '2027-11-02', 'confirmado'),
  ('nacional', 'Buen Fin', 'comercial', '2027-11-12', '2027-11-15', 'por_confirmar'),
  ('nacional', 'Puente de la Revolución Mexicana', 'festivo', '2027-11-13', '2027-11-15', 'confirmado'),
  ('nacional', 'Día de la Virgen de Guadalupe', 'festivo', '2027-12-12', '2027-12-12', 'confirmado'),
  ('nacional', 'Posadas navideñas', 'temporada', '2027-12-16', '2027-12-24', 'confirmado'),
  ('nacional', 'Nochebuena y Navidad', 'festivo', '2027-12-24', '2027-12-25', 'confirmado'),
  ('nacional', 'Fin de año', 'festivo', '2027-12-31', '2027-12-31', 'confirmado')
on conflict do nothing;

-- 8. Trabajos programados (secreto de Vault de meta-insights, como v49)
select cron.unschedule(j) from unnest(array['predictivo-features','predictivo-diario','predictivo-diario-2','predictivo-contexto']) j
 where exists (select 1 from cron.job where jobname = j);
select cron.schedule('predictivo-features', '5 * * * *', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/predictivo',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"features"}'::jsonb, timeout_milliseconds := 150000); $$);
select cron.schedule('predictivo-diario', '30 11 * * *', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/predictivo',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"diario"}'::jsonb, timeout_milliseconds := 150000); $$);
-- Segunda pasada: empresas que no alcanzaron a procesarse en la primera.
select cron.schedule('predictivo-diario-2', '50 11 * * *', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/predictivo',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"diario"}'::jsonb, timeout_milliseconds := 150000); $$);
select cron.schedule('predictivo-contexto', '0 12 * * 6', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/predictivo',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"contexto"}'::jsonb, timeout_milliseconds := 150000); $$);

select json_build_object(
  'tablas', (select json_agg(relname order by relname) from pg_class where relname in
             ('calendar_events','company_event_hidden','content_features','trend_snapshots','predictive_runs',
              'predictive_ideas','predictive_outcomes','predictive_model_params') and relrowsecurity),
  'eventos_nacionales', (select count(*) from calendar_events where scope = 'nacional'),
  'cron', (select json_agg(jobname order by jobname) from cron.job where jobname like 'predictivo%'),
  'settle', (select pg_get_function_identity_arguments(oid) from pg_proc where proname = 'ai_settle')
);
