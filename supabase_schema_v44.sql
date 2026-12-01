-- ============================================================
-- MAHP — Esquema v44: seguimiento de respuestas, sin despedidas
-- ============================================================
-- Ajuste de message_response_stats (v43). Un mensaje del cliente que es
-- solo una despedida corta ("gracias", "ok", "perfecto", sin "?") y que
-- nadie contestó ya no cuenta como "sin respuesta": no pide respuesta.
-- Si el equipo sí contestó, se sigue contando normal. Se informa
-- aparte cuántas despedidas quedaron sin contestar.
-- Tampoco cuentan los mensajes sin respuesta de conversaciones donde
-- MAHP no registró NINGUNA respuesta (192 de 217 en La Casa del Centro,
-- casi todos de nov 2–22): pudieron contestarse fuera de MAHP antes de
-- que se guardaran esas respuestas, o no pedían respuesta (proveedores,
-- "hola" sueltos). Se informan aparte para revisarlos.
-- Motivo: con los datos de La Casa del Centro (30 días), más de la
-- mitad de los "sin respuesta" eran despedidas y el % en < 1 h quedaba
-- muy por debajo del indicador de Instagram.
-- Solo reemplaza la función; no cambia datos. Requiere v43.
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
         -- Despedida corta ("gracias", "ok", "perfecto"…): no pide respuesta.
         (msg.direction = 'inbound' and char_length(coalesce(msg.content, '')) <= 60 and position('?' in coalesce(msg.content, '')) = 0
          and coalesce(msg.content, '') ~* '(gracias|^\s*ok|okey|okay|perfecto|de acuerdo|excelente|genial|listo|vale|sale|👍|🙏|☺️)') as cierre,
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
  select i.channel, i.cierre, i.sent_at as recibido, r.sent_at as respondido, r.sender_type as quien,
         extract(epoch from (r.sent_at - i.sent_at)) / 60.0 as minutos
  from inicios i
  left join lateral (
    select o.sent_at, o.sender_type from m o
    where o.conversation_id = i.conversation_id and o.direction = 'outbound' and o.sent_at >= i.sent_at
    order by o.sent_at, o.id limit 1
  ) r on true
  -- Sin respuesta: no cuenta si tiene menos de 1 h (aún puede contestarse)
  -- ni si es una despedida ("gracias", "ok"…), que no pide respuesta.
  where r.sent_at is not null
     or (i.sent_at < now() - interval '1 hour' and not i.cierre
         -- Conversación sin NINGUNA respuesta registrada en MAHP: pudo
         -- contestarse fuera de MAHP antes de que se guardaran esas
         -- respuestas, o no pedía respuesta. Se informa aparte.
         and exists (select 1 from messages o where o.conversation_id = i.conversation_id and o.direction = 'outbound'))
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
  'conversaciones_sin_respuesta_registrada', (select count(distinct i.conversation_id) from inicios i
      where not exists (select 1 from messages o where o.conversation_id = i.conversation_id and o.direction = 'outbound')),
  'despedidas_sin_respuesta', (select count(*) from inicios i where i.cierre
      and not exists (select 1 from m o where o.conversation_id = i.conversation_id and o.direction = 'outbound' and o.sent_at >= i.sent_at)),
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
