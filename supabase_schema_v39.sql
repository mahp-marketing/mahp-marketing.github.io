-- ============================================================
-- MAHP — Esquema v39: archivo de historias de Instagram
-- ============================================================
-- Qué agrega (aditiva):
--   1. meta_content_insights.archived_path: ruta de la copia de la
--      imagen de la historia (o su portada si es video) en el bucket
--      "historias". Meta borra la historia y su imagen a las 24 h; la
--      copia queda para revisar el rendimiento.
--   2. Bucket privado "historias" (5 MB, solo imágenes). Carpeta por
--      empresa: <company_id>/<media_id>.jpg. Solo la Edge Function
--      meta-insights (service role) escribe. Leen todos los miembros
--      de la empresa y super_admin (decisión del PO, 2026-11-29: igual
--      que las estadísticas de Redes sociales).
--   3. pg_cron "meta-historias" cada 2 horas: { modo: 'historias' }
--      actualiza las cifras de las historias vivas y archiva las nuevas.
--      Mismo secreto de Vault que meta-insights (cron_secret_ok, v29).
-- Requiere v29.
-- ============================================================

alter table meta_content_insights add column if not exists archived_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('historias', 'historias', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

drop policy if exists "historias_select" on storage.objects;
create policy "historias_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'historias'
         and (public.my_role() = 'super_admin'
              or (storage.foldername(name))[1] = public.my_company_id()::text));
-- Sin políticas de insert/update/delete: solo service role escribe.

select cron.unschedule('meta-historias')
where exists (select 1 from cron.job where jobname = 'meta-historias');

select cron.schedule(
  'meta-historias',
  '40 */2 * * *',
  $$
  select net.http_post(
    url     := 'https://qahhwfthhvacumeitgan.supabase.co/functions/v1/meta-insights',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_insights_cron_secret')
    ),
    body    := '{"modo":"historias"}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);

select json_build_object(
  'columna', exists (select 1 from information_schema.columns where table_name = 'meta_content_insights' and column_name = 'archived_path'),
  'bucket', (select json_build_object('id', id, 'public', public) from storage.buckets where id = 'historias'),
  'cron', (select json_agg(jobname) from cron.job where jobname = 'meta-historias')
);
