-- ============================================================
-- Esquema v76: aprendizaje continuo de hashtags (Hashtag Opportunities, fase 4)
-- Pedido del PO (2026-12-13): cada publicación propia con resultados se
-- guarda con su industria, hashtags, reproducciones, me gusta, comentarios,
-- compartidos, guardados y tasa de interacción, y se usa para recalcular el
-- Opportunity Score.
--   1. hashtag_post_performance: una fila por publicación propia madura y
--      hashtag (ventana de 180 días). Solo la escribe la función hashtags;
--      cada empresa lee solo las suyas. El aprendizaje entre negocios sigue
--      en hashtag_industry_performance (sin empresas, ≥ 3 negocios).
--   2. Cron diario 'hashtags-aprender' (12:15 UTC): recalcula el ajuste por
--      resultados propios de las recomendaciones guardadas, sin IA ni Instagram.
-- Ejecutar completo, de una sola vez. Es idempotente.
-- ============================================================

create table if not exists hashtag_post_performance (
  company_id    bigint not null references companies(id) on delete cascade,
  media_id      text not null,
  channel       text not null,
  industry      text,
  tag           text not null,
  published_at  timestamptz,
  views         numeric,
  likes         numeric,
  comments      numeric,
  shares        numeric,
  saved         numeric,
  interacciones numeric,
  tasa          numeric,                 -- interacciones / alcance, en %
  indice        int not null check (indice between 0 and 100),
  updated_at    timestamptz not null default now(),
  primary key (company_id, media_id, tag)
);
create index if not exists hashtag_post_performance_tag on hashtag_post_performance (company_id, tag);

alter table hashtag_post_performance enable row level security;
drop policy if exists "hashtag_post_performance_select" on hashtag_post_performance;
create policy "hashtag_post_performance_select" on hashtag_post_performance for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
revoke all on hashtag_post_performance from anon;
revoke insert, update, delete on hashtag_post_performance from authenticated;
grant select on hashtag_post_performance to authenticated;

-- Cron diario (mismo secreto que los demás crons de la función hashtags).
select cron.unschedule('hashtags-aprender') where exists (select 1 from cron.job where jobname = 'hashtags-aprender');
select cron.schedule('hashtags-aprender', '15 12 * * *', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/hashtags',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"aprender"}'::jsonb, timeout_milliseconds := 150000); $$);

select 'v76 ok' as resultado,
  (select relrowsecurity from pg_class where relname = 'hashtag_post_performance') as rls,
  (select count(*) from cron.job where jobname = 'hashtags-aprender') as cron;
