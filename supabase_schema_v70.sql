-- ============================================================
-- MAHP — Esquema v70: medios generativos — costo, video animado con Claude y barrido
-- ============================================================
-- Sobre v69. Agrega:
--   media_generations.costo_usd     costo estimado de cada generación (imagen 0.04, video 0.07/s, animación = Claude)
--   media_generations.guion         guion de escenas del video animado (JSON validado por la función)
--   media_generations.tipo          + 'animacion' (video por plantilla: Claude escribe, el navegador dibuja)
--   use_case 'video_animado'        presupuesto de IA propio para los guiones
--   cron media-barrido              cada 5 min, solo si hay trabajos en cola: recupera resultados sin
--                                   webhook, reintenta atorados y vence los de más de 2 h (devuelve cuota)
-- ============================================================

alter table media_generations add column if not exists costo_usd numeric(8,4) check (costo_usd is null or costo_usd >= 0);
alter table media_generations add column if not exists guion jsonb;

alter table media_generations drop constraint if exists media_generations_tipo_check;
alter table media_generations add constraint media_generations_tipo_check check (tipo in ('imagen','video','animacion'));
alter table media_generations drop constraint if exists media_generations_animacion_check;
alter table media_generations add constraint media_generations_animacion_check check (tipo <> 'animacion' or guion is not null);
create index if not exists media_generations_animacion_dia on media_generations (company_id, created_at) where tipo = 'animacion';

alter table ai_usage drop constraint if exists ai_usage_use_case_check;
alter table ai_usage add constraint ai_usage_use_case_check
  check (use_case in ('social_respuesta','playground','calendario','aprendizaje','campanas','contenido','inspiracion','predictivo',
                      'contenido_ia','oportunidades','video_animado'));

select cron.unschedule('media-barrido') where exists (select 1 from cron.job where jobname = 'media-barrido');
select cron.schedule('media-barrido', '*/5 * * * *', $$
  select net.http_post(url := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/media-webhook',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')),
    body := '{"modo":"barrido"}'::jsonb, timeout_milliseconds := 150000)
   where exists (select 1 from media_generations where estado in ('en_cola','procesando') and tipo <> 'animacion' and updated_at < now() - interval '3 minutes'); $$);

select json_build_object(
  'columnas', (select json_agg(column_name order by column_name) from information_schema.columns
               where table_name = 'media_generations' and column_name in ('costo_usd','guion')),
  'tipo', (select pg_get_constraintdef(oid) from pg_constraint where conname = 'media_generations_tipo_check'),
  'use_case', (select pg_get_constraintdef(oid) from pg_constraint where conname = 'ai_usage_use_case_check'),
  'cron', (select json_agg(jobname) from cron.job where jobname = 'media-barrido')
);
