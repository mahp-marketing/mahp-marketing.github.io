-- ============================================================
-- MAHP — Esquema v43: seguimiento de respuestas a mensajes
-- ============================================================
-- Qué agrega (solo una función de lectura; no cambia datos):
--   message_response_stats(p_company_id, p_days) → json con el tiempo
--   de respuesta de la empresa, parecido al indicador "Seguimiento de
--   respuestas a mensajes" de Instagram, calculado con los mensajes que
--   MAHP guarda:
--     * Cada "mensaje recibido" = el primer mensaje del cliente después
--       de una respuesta del negocio (los mensajes seguidos cuentan
--       como uno, igual que una pregunta en varias partes).
--     * Su respuesta = el primer mensaje saliente después (equipo desde
--       MAHP o desde la app de Meta, o la IA en automático).
--     * Los que siguen sin respuesta y tienen menos de 1 h no cuentan
--       todavía (aún pueden contestarse a tiempo).
--   Devuelve totales por red, % en < 10 min / < 1 h / < 24 h, mediana,
--   cuántas respondió la IA y cuántas el equipo, respuestas de IA por
--   mensaje recibido y el % en < 10 min por hora del día (hora de
--   México) para ubicar las horas lentas.
--   SECURITY INVOKER: corre con el RLS del usuario (solo ve su empresa).
-- Requiere v20 y v26.
-- ============================================================

create or replace function message_response_stats(p_company_id bigint, p_days int default 30)
returns json
language sql
stable
security invoker
set search_path = public
as $$
with m as (
  select msg.id, msg.conversation_id, msg.direction, msg.sender_type, msg.sent_at, c.channel,
         lag(msg.direction) over (partition by msg.conversation_id order by msg.sent_at, msg.id) as previo
  from messages msg
  join conversations c on c.id = msg.conversation_id
  where msg.company_id = p_company_id
    and not coalesce(msg.legacy_ai_suggestion, false)
    and msg.sent_at >= now() - make_interval(days => least(greatest(p_days, 1), 90) + 2)
),
inicios as (
  select * from m
  where direction = 'inbound' and (previo is null or previo = 'outbound')
    and sent_at >= now() - make_interval(days => least(greatest(p_days, 1), 90))
),
pares as (
  select i.channel, i.sent_at as recibido, r.sent_at as respondido, r.sender_type as quien,
         extract(epoch from (r.sent_at - i.sent_at)) / 60.0 as minutos
  from inicios i
  left join lateral (
    select o.sent_at, o.sender_type from m o
    where o.conversation_id = i.conversation_id and o.direction = 'outbound' and o.sent_at >= i.sent_at
    order by o.sent_at, o.id limit 1
  ) r on true
  -- Sin respuesta y con menos de 1 h: aún no cuenta.
  where r.sent_at is not null or i.sent_at < now() - interval '1 hour'
),
resumen as (
  select coalesce(channel, 'total') as red,
         count(*) as recibidos,
         count(respondido) as respondidos,
         count(*) filter (where minutos < 10) as en_10min,
         count(*) filter (where minutos < 60) as en_1h,
         count(*) filter (where minutos < 1440) as en_24h,
         round((percentile_cont(0.5) within group (order by minutos))::numeric, 1) as mediana_min,
         count(*) filter (where quien = 'ia') as por_ia,
         count(*) filter (where quien is not null and quien <> 'ia') as por_equipo,
         round((percentile_cont(0.5) within group (order by minutos) filter (where quien = 'ia'))::numeric, 1) as mediana_ia_min,
         round((percentile_cont(0.5) within group (order by minutos) filter (where quien is not null and quien <> 'ia'))::numeric, 1) as mediana_equipo_min
  from pares
  group by grouping sets ((channel), ())
),
mensajes as (
  select coalesce(channel, 'total') as red,
         count(*) filter (where direction = 'inbound') as entrantes,
         count(*) filter (where direction = 'outbound' and sender_type = 'ia') as salientes_ia
  from m
  where sent_at >= now() - make_interval(days => least(greatest(p_days, 1), 90))
  group by grouping sets ((channel), ())
),
horas as (
  select extract(hour from recibido at time zone 'America/Mexico_City')::int as hora,
         count(*) as recibidos,
         count(*) filter (where minutos < 10) as en_10min
  from pares group by 1
)
select json_build_object(
  'dias', least(greatest(p_days, 1), 90),
  'calculado', now(),
  'redes', (select coalesce(json_agg(json_build_object(
      'red', r.red, 'recibidos', r.recibidos, 'respondidos', r.respondidos,
      'en_10min', r.en_10min, 'en_1h', r.en_1h, 'en_24h', r.en_24h, 'mediana_min', r.mediana_min,
      'por_ia', r.por_ia, 'por_equipo', r.por_equipo,
      'mediana_ia_min', r.mediana_ia_min, 'mediana_equipo_min', r.mediana_equipo_min,
      'mensajes_entrantes', coalesce(x.entrantes, 0), 'respuestas_ia', coalesce(x.salientes_ia, 0))), '[]'::json)
    from resumen r left join mensajes x on x.red = r.red),
  'horas', (select coalesce(json_agg(json_build_object('hora', hora, 'recibidos', recibidos, 'en_10min', en_10min) order by hora), '[]'::json) from horas)
);
$$;

revoke execute on function message_response_stats(bigint, int) from public, anon;
grant execute on function message_response_stats(bigint, int) to authenticated;

select json_build_object('funcion', exists (select 1 from pg_proc where proname = 'message_response_stats'));
