-- ============================================================
-- MAHP — Esquema v47: Inspiración — "Lo Mejor de MAHP" (fases 1 y 2)
-- ============================================================
-- Decisiones del PO (2026-12-01):
--   * El bloque 💡 Inspiración va en la pestaña Calendario.
--   * Compartir el contenido entre empresas se autoriza aceptando los
--     TÉRMINOS de la comunidad MAHP. El texto legal lo aporta MAHP: el
--     super_admin lo publica desde el panel de administración (aquí no
--     se escribe ningún texto legal). Mientras no haya términos
--     publicados, o una empresa no los acepte, NADA de esa empresa se
--     comparte.
--   * Se comparte: imagen, formato, red, giro, fecha y cifras. Nunca el
--     nombre de la empresa ni el texto de la publicación (la IA usa el
--     texto para detectar el patrón, pero no se muestra).
--   * Fuentes externas (YouTube Shorts, cuentas de Instagram elegidas):
--     fase 3, después.
--
-- Qué agrega:
--   1. companies.industry (giro). Lo cambia el company_admin o el
--      super_admin con set_company_industry().
--   2. platform_terms: versiones publicadas de los términos (solo
--      super_admin escribe; todos leen). company_terms_acceptance: qué
--      empresa aceptó qué versión, quién y cuándo (accept_platform_terms,
--      solo company_admin).
--   3. inspiration_items: caché diaria del ranking (tabla cerrada al
--      navegador: se lee con get_mahp_inspiration(), que nunca devuelve
--      la empresa ni el texto). La llena refresh_mahp_inspiration() con
--      pg_cron todos los días 11:00 UTC (después de meta-insights).
--   4. inspiration_adaptations: versiones adaptadas que la IA generó
--      para cada empresa (privadas de esa empresa).
--   5. ai_usage.use_case admite 'inspiracion'.
--
-- Score MAHP (0–100): puntos = vistas×0.1 + likes×1 + comentarios×3 +
-- compartidos×5 + guardados×5; el score es el percentil de esos puntos
-- dentro del mismo formato (reel o publicación) y periodo. Engagement =
-- (likes + comentarios + compartidos + guardados) ÷ alcance. Historias
-- no participan (no tienen likes ni comentarios).
-- Requiere v2, v28, v29.
-- ============================================================

-- 1. Giro
alter table companies add column if not exists industry text
  check (industry in ('restaurante','cafeteria','retail','belleza','servicios','salud','educacion','inmobiliaria','automotriz','otro'));

create or replace function set_company_industry(p_company_id bigint, p_industry text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (my_role() = 'super_admin' or (my_company_id() = p_company_id and my_role() = 'company_admin')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  update companies set industry = p_industry where id = p_company_id;
end $$;
revoke execute on function set_company_industry(bigint, text) from public, anon;
grant execute on function set_company_industry(bigint, text) to authenticated;

-- 2. Términos de la comunidad
create table platform_terms (
  id           bigint generated always as identity primary key,
  version      text not null unique check (char_length(version) between 1 and 40),
  title        text not null check (char_length(title) between 1 and 200),
  body         text not null check (char_length(body) between 20 and 100000),
  published_at timestamptz not null default now(),
  created_by   uuid references profiles(id) on delete set null
);
alter table platform_terms enable row level security;
create policy "platform_terms_select" on platform_terms for select to authenticated using (true);
create policy "platform_terms_insert" on platform_terms for insert to authenticated with check (my_role() = 'super_admin');
revoke all on platform_terms from anon;
revoke update, delete on platform_terms from authenticated;   -- una versión publicada no se edita: se publica otra

create table company_terms_acceptance (
  id          bigint generated always as identity primary key,
  company_id  bigint not null references companies(id) on delete cascade,
  terms_id    bigint not null references platform_terms(id) on delete restrict,
  accepted_by uuid references profiles(id) on delete set null,
  accepted_at timestamptz not null default now(),
  unique (company_id, terms_id)
);
alter table company_terms_acceptance enable row level security;
create policy "terms_acceptance_select" on company_terms_acceptance for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
revoke all on company_terms_acceptance from anon;
revoke insert, update, delete on company_terms_acceptance from authenticated;

create or replace function accept_platform_terms(p_terms_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v_company bigint := my_company_id();
begin
  if v_company is null or my_role() <> 'company_admin' then
    raise exception 'Solo el administrador de la empresa puede aceptar los términos' using errcode = '42501';
  end if;
  if p_terms_id <> (select id from platform_terms order by published_at desc limit 1) then
    raise exception 'Esa no es la versión vigente de los términos';
  end if;
  insert into company_terms_acceptance (company_id, terms_id, accepted_by)
  values (v_company, p_terms_id, auth.uid()) on conflict (company_id, terms_id) do nothing;
  insert into audit_log (actor_id, company_id, action, target_type, target_id, details)
  values (auth.uid(), v_company, 'terminos_aceptados', 'platform_terms', p_terms_id::text, null);
end $$;
revoke execute on function accept_platform_terms(bigint) from public, anon;
grant execute on function accept_platform_terms(bigint) to authenticated;

-- Empresas que comparten: aceptaron la versión VIGENTE.
create or replace function sharing_companies()
returns setof bigint language sql stable security definer set search_path = public as $$
  select a.company_id from company_terms_acceptance a
  join companies c on c.id = a.company_id and c.active
  where a.terms_id = (select id from platform_terms order by published_at desc limit 1)
$$;
revoke execute on function sharing_companies() from public, anon, authenticated;

-- 3. Caché del ranking
create table inspiration_items (
  id              bigint generated always as identity primary key,
  computed_on     date not null default current_date,
  period_days     int not null check (period_days in (7, 30, 90)),
  source_company  bigint not null references companies(id) on delete cascade,   -- NUNCA se expone
  channel         text not null,
  media_id        text not null,                                                  -- NUNCA se expone
  media_type      text not null,                                                  -- REELS | IMAGE | CAROUSEL_ALBUM | VIDEO | post…
  industry        text,
  published_at    timestamptz,
  thumbnail_url   text,
  caption         text,                                                           -- solo para la IA; NUNCA se expone
  metrics         jsonb not null default '{}',
  engagement_rate numeric(6,2),
  score           int not null check (score between 0 and 100),
  pattern         text,
  pattern_at      timestamptz,
  unique (computed_on, period_days, channel, media_id)
);
create index inspiration_items_lookup on inspiration_items (computed_on, period_days, score desc);
alter table inspiration_items enable row level security;   -- sin políticas: el navegador no la lee
revoke all on inspiration_items from anon, authenticated;

create or replace function refresh_mahp_inspiration()
returns json language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  delete from inspiration_items where computed_on < current_date - 7;
  delete from inspiration_items where computed_on = current_date;
  with base as (
    select d.dias, mci.company_id, mci.channel, mci.media_id,
           case when mci.media_type = 'REELS' then 'REELS' else coalesce(mci.media_type, 'post') end as media_type,
           c.industry, mci.published_at, mci.thumbnail_url, mci.caption, mci.metrics,
           coalesce((mci.metrics->>'views')::numeric, (mci.metrics->>'post_media_view')::numeric, 0) as vistas,
           coalesce((mci.metrics->>'reach')::numeric, (mci.metrics->>'post_impressions_unique')::numeric) as alcance,
           coalesce((mci.metrics->>'likes')::numeric, 0) as likes,
           coalesce((mci.metrics->>'comments')::numeric, 0) as comentarios,
           coalesce((mci.metrics->>'shares')::numeric, 0) as compartidos,
           coalesce((mci.metrics->>'saved')::numeric, 0) as guardados
    from (values (7), (30), (90)) d(dias)
    join meta_content_insights mci on mci.published_at >= now() - make_interval(days => d.dias)
    join companies c on c.id = mci.company_id
    where mci.company_id in (select sharing_companies())
      and mci.media_type is distinct from 'STORY'
      and mci.original_status = 'disponible'
      and mci.metrics <> '{}'::jsonb
  ),
  puntos as (
    select b.*, (vistas * 0.1 + likes + comentarios * 3 + compartidos * 5 + guardados * 5) as pts,
           case when media_type = 'REELS' then 'reel' else 'publicacion' end as grupo
    from base b
  ),
  rankeado as (
    select p.*, round(100 * percent_rank() over (partition by dias, grupo order by pts))::int as score
    from puntos p
  )
  insert into inspiration_items (period_days, source_company, channel, media_id, media_type, industry, published_at,
                                 thumbnail_url, caption, metrics, engagement_rate, score)
  select dias, company_id, channel, media_id, media_type, industry, published_at, thumbnail_url, left(caption, 500),
         jsonb_strip_nulls(jsonb_build_object('views', nullif(vistas, 0), 'reach', alcance, 'likes', likes, 'comments', comentarios,
                                              'shares', compartidos, 'saved', guardados)),
         case when alcance > 0 then round(100 * (likes + comentarios + compartidos + guardados) / alcance, 2) end,
         score
  from rankeado
  on conflict (computed_on, period_days, channel, media_id) do nothing;
  get diagnostics v_n = row_count;
  -- Reutiliza el patrón ya detectado para la misma pieza (no se paga dos veces).
  update inspiration_items i set pattern = p.pattern, pattern_at = p.pattern_at
  from (select distinct on (channel, media_id) channel, media_id, pattern, pattern_at from inspiration_items
        where pattern is not null order by channel, media_id, pattern_at desc) p
  where i.computed_on = current_date and i.pattern is null and p.channel = i.channel and p.media_id = i.media_id;
  return json_build_object('filas', v_n, 'empresas', (select count(*) from sharing_companies()));
end $$;
revoke execute on function refresh_mahp_inspiration() from public, anon, authenticated;

-- Lectura para el navegador: nunca devuelve empresa, media_id ni texto.
create or replace function get_mahp_inspiration(p_days int default 30, p_industry text default null, p_limit int default 10)
returns table (item_id bigint, media_type text, channel text, industry text, published_at timestamptz,
               thumbnail_url text, metrics jsonb, engagement_rate numeric, score int, pattern text, es_mia boolean)
language sql stable security definer set search_path = public as $$
  select i.id, i.media_type, i.channel, i.industry, i.published_at, i.thumbnail_url, i.metrics, i.engagement_rate, i.score,
         i.pattern, (i.source_company = my_company_id())
  from inspiration_items i
  where auth.uid() is not null
    and i.computed_on = (select max(computed_on) from inspiration_items)
    and i.period_days = case when p_days in (7, 30, 90) then p_days else 30 end
    and (p_industry is null or i.industry = p_industry)
  order by i.score desc, i.engagement_rate desc nulls last
  limit least(greatest(coalesce(p_limit, 10), 1), 30)
$$;
revoke execute on function get_mahp_inspiration(int, text, int) from public, anon;
grant execute on function get_mahp_inspiration(int, text, int) to authenticated;

-- 4. Versiones adaptadas (privadas de cada empresa)
create table inspiration_adaptations (
  id          bigint generated always as identity primary key,
  company_id  bigint not null references companies(id) on delete cascade,
  item_id     bigint references inspiration_items(id) on delete set null,
  formato     text,
  resultado   jsonb not null,             -- {idea, gancho, guion, copy, cta, hashtags[]}
  created_by  uuid references profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index inspiration_adaptations_company on inspiration_adaptations (company_id, created_at desc);
alter table inspiration_adaptations enable row level security;
create policy "adaptations_select" on inspiration_adaptations for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
create policy "adaptations_delete" on inspiration_adaptations for delete to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
revoke all on inspiration_adaptations from anon;
revoke insert, update on inspiration_adaptations from authenticated;

-- 5. Uso de IA
alter table ai_usage drop constraint if exists ai_usage_use_case_check;
alter table ai_usage add constraint ai_usage_use_case_check
  check (use_case in ('social_respuesta','playground','calendario','aprendizaje','campanas','contenido','inspiracion'));

-- 6. Ranking diario 11:00 UTC (después de meta-insights 09:15)
select cron.unschedule('inspiracion-diaria') where exists (select 1 from cron.job where jobname = 'inspiracion-diaria');
select cron.schedule('inspiracion-diaria', '0 11 * * *', $$ select refresh_mahp_inspiration(); $$);

select json_build_object(
  'giro', exists (select 1 from information_schema.columns where table_name = 'companies' and column_name = 'industry'),
  'tablas', (select json_agg(relname order by relname) from pg_class where relname in
             ('platform_terms','company_terms_acceptance','inspiration_items','inspiration_adaptations') and relrowsecurity),
  'cron', (select json_agg(jobname) from cron.job where jobname = 'inspiracion-diaria'),
  'primera_corrida', refresh_mahp_inspiration()
);
