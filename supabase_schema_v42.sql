-- ============================================================
-- MAHP — Esquema v42: directorio de contactos y promociones dentro
-- de la ventana de 24 h
-- ============================================================
-- Qué agrega (aditiva):
--   1. customer_identities: usuario de Instagram, nombre de perfil,
--      seguidores, si sigue a la cuenta / la cuenta lo sigue (solo
--      Instagram lo da), fecha de revisión del perfil y fecha de su
--      último mensaje ENTRANTE (define la ventana de 24 h de Meta).
--      Lo llena meta-webhook; la función "contactos" puede refrescar.
--   2. customers: etiquetas (tags) y "no enviar promociones"
--      (promo_opt_out). Los edita cualquier miembro de la empresa, como
--      el resto del cliente (RLS de v20, decisión del PO 2026-11-30:
--      el directorio lo ve toda la empresa).
--   3. promo_broadcasts / promo_broadcast_recipients: registro de cada
--      envío masivo y de cada destinatario. Solo la Edge Function
--      "promociones" escribe; leen admin, director y super_admin.
--      Meta solo permite estos envíos a quien escribió en las últimas
--      24 h (messaging_type RESPONSE); nunca con etiqueta.
-- Requiere v20 y v3 (audit_log).
-- ============================================================

alter table customer_identities
  add column if not exists username                text,
  add column if not exists profile_name            text,
  add column if not exists follower_count          int,
  add column if not exists is_user_follow_business boolean,
  add column if not exists is_business_follow_user boolean,
  add column if not exists profile_checked_at      timestamptz,
  add column if not exists last_inbound_at         timestamptz;

alter table customers
  add column if not exists tags          text[] not null default '{}',
  add column if not exists promo_opt_out boolean not null default false;

-- Último mensaje del cliente, desde el historial existente.
update customer_identities ci set last_inbound_at = x.ultimo
from (
  select c.company_id, c.channel, c.meta_thread_id, max(m.sent_at) ultimo
  from messages m join conversations c on c.id = m.conversation_id
  where m.direction = 'inbound'
  group by c.company_id, c.channel, c.meta_thread_id
) x
where ci.company_id = x.company_id and ci.channel = x.channel and ci.external_id = x.meta_thread_id
  and ci.last_inbound_at is null;

-- Usuario de Instagram que ya teníamos como nombre ("@usuario").
update customer_identities set username = substr(display_name, 2)
where channel = 'instagram' and username is null and display_name like '@%' and display_name !~ '\s';

create index if not exists customer_identities_inbound_idx on customer_identities (company_id, last_inbound_at desc);

-- 3. Envíos masivos
create table promo_broadcasts (
  id           bigint generated always as identity primary key,
  company_id   bigint not null references companies(id) on delete cascade,
  created_by   uuid references profiles(id) on delete set null,
  message      text not null check (char_length(message) between 1 and 1000),
  filters      jsonb not null default '{}',     -- {channel, tag}
  total        int not null default 0,
  sent         int not null default 0,
  failed       int not null default 0,
  status       text not null default 'enviando' check (status in ('enviando','terminado','error')),
  created_at   timestamptz not null default now(),
  finished_at  timestamptz
);
create index promo_broadcasts_company_idx on promo_broadcasts (company_id, created_at desc);

create table promo_broadcast_recipients (
  id            bigint generated always as identity primary key,
  broadcast_id  bigint not null references promo_broadcasts(id) on delete cascade,
  company_id    bigint not null references companies(id) on delete cascade,
  identity_id   bigint references customer_identities(id) on delete set null,
  status        text not null check (status in ('enviado','fallido')),
  error         text,
  sent_at       timestamptz not null default now()
);
create index promo_recipients_broadcast_idx on promo_broadcast_recipients (broadcast_id);

alter table promo_broadcasts enable row level security;
alter table promo_broadcast_recipients enable row level security;
create policy "promo_broadcasts_select" on promo_broadcasts for select to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
create policy "promo_recipients_select" on promo_broadcast_recipients for select to authenticated
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin','director')));
revoke all on promo_broadcasts, promo_broadcast_recipients from anon;
revoke insert, update, delete on promo_broadcasts, promo_broadcast_recipients from authenticated;

select json_build_object(
  'columnas_identidad', (select count(*) from information_schema.columns where table_name = 'customer_identities'
                         and column_name in ('username','profile_name','follower_count','is_user_follow_business','is_business_follow_user','profile_checked_at','last_inbound_at')),
  'columnas_cliente', (select count(*) from information_schema.columns where table_name = 'customers' and column_name in ('tags','promo_opt_out')),
  'con_ultimo_mensaje', (select count(*) from customer_identities where last_inbound_at is not null),
  'con_usuario', (select count(*) from customer_identities where username is not null),
  'tablas', (select json_agg(relname) from pg_class where relname in ('promo_broadcasts','promo_broadcast_recipients') and relrowsecurity)
);
