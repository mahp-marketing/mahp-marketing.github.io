-- ============================================================
-- Esquema v74: Opportunity Feed de hashtags (Hashtag Opportunities, fase 2)
-- Pedido del PO (2026-12-13). Decisión: solo se guarda el RESUMEN de cada
-- tema (tema, formato, palabras clave, hashtags, idea y números); nunca los
-- textos, las cuentas ni los enlaces de publicaciones de terceros.
-- Lo escribe solo la función hashtags (service role); la empresa lo lee.
-- (v73 lo usa otra sesión: Analizar marca.)
-- Ejecutar completo, de una sola vez. Es idempotente.
-- ============================================================

create table if not exists hashtag_opportunity_feed (
  id                     bigint generated always as identity primary key,
  company_id             bigint not null references companies(id) on delete cascade,
  semana                 date not null,
  tema                   text not null check (char_length(tema) between 1 and 80),
  formato                text not null,
  palabras_clave         text[] not null default '{}',
  hashtags               text[] not null default '{}',
  idea                   text,
  posts_analizados       int not null check (posts_analizados > 0),
  interacciones_promedio int not null check (interacciones_promedio >= 0),
  crecimiento            int,
  confianza              text not null check (confianza in ('Baja','Media','Alta')),
  created_at             timestamptz not null default now()
);
create index if not exists hashtag_opportunity_feed_company on hashtag_opportunity_feed (company_id, semana desc);

alter table hashtag_opportunity_feed enable row level security;
drop policy if exists "hashtag_opportunity_feed_select" on hashtag_opportunity_feed;
create policy "hashtag_opportunity_feed_select" on hashtag_opportunity_feed for select to authenticated
  using (my_role() = 'super_admin' or company_id = my_company_id());
revoke all on hashtag_opportunity_feed from anon;
revoke insert, update, delete on hashtag_opportunity_feed from authenticated;
grant select on hashtag_opportunity_feed to authenticated;

select 'v74 ok' as resultado,
  (select relrowsecurity from pg_class where relname = 'hashtag_opportunity_feed') as rls,
  (select count(*) from pg_policies where tablename = 'hashtag_opportunity_feed') as politicas;
