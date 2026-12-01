-- ============================================================
-- MAHP — Esquema v45: seguimiento de respuestas, rápido
-- ============================================================
-- Problema: message_response_stats (v43/v44) se cancelaba con
-- "statement timeout" en la app. El rol authenticated tiene un límite
-- de ~8 s, y la función revisaba el RLS fila por fila y buscaba la
-- respuesta de cada mensaje con una subconsulta aparte.
-- Cambios (mismo resultado, mismas reglas de v44):
--   1. SECURITY DEFINER con la autorización explícita al inicio: solo
--      super_admin o un miembro activo de esa empresa (my_company_id()).
--      Antes la daba el RLS; ahora la revisa la función, una sola vez.
--   2. La primera respuesta de cada mensaje sale de una función de
--      ventana (siguiente saliente en la conversación), no de una
--      subconsulta por mensaje.
--   3. Índices en messages para filtrar por empresa y fecha, y por
--      conversación.
-- Requiere v43 y v44.
-- ============================================================

create index if not exists messages_company_sent_idx on messages (company_id, sent_at);
create index if not exists messages_conversation_sent_idx on messages (conversation_id, sent_at);

create or replace function message_response_stats(p_company_id bigint, p_days int default 30)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_dias int := least(greatest(coalesce(p_days, 30), 1), 90);
  v_res json;
begin
  if not (my_role() = 'super_admin' or my_company_id() = p_company_id) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  with m as (
    select msg.id, msg.conversation_id, msg.direction, msg.sender_type, msg.sent_at, c.channel,
           (msg.direction = 'inbound' and char_length(coalesce(msg.content, '')) <= 60 and position('?' in coalesce(msg.content, '')) = 0
            and coalesce(msg.content, '') ~* '(gracias|^\s*ok|okey|okay|perfecto|de acuerdo|excelente|genial|listo|vale|sale|👍|🙏|☺️)') as cierre,
           lag(msg.direction) over w as previo,
           -- Hora del siguiente mensaje saliente en la conversación (incluye este).
           min(msg.sent_at) filter (where msg.direction = 'outbound')
             over (partition by msg.conversation_id order by msg.sent_at, msg.id rows between current row and unbounded following) as sig_salida
    from messages msg
    join conversations c on c.id = msg.conversation_id
    where msg.company_id = p_company_id
      and not coalesce(msg.legacy_ai_suggestion, false)
      and msg.sent_at >= now() - make_interval(days => v_dias + 2)
    window w as (partition by msg.conversation_id order by msg.sent_at, msg.id)
  ),
  -- Quién mandó cada saliente (para saber si la primera respuesta fue de la IA).
  salidas as (
    select distinct on (conversation_id, sent_at) conversation_id, sent_at, sender_type
    from m where direction = 'outbound' order by conversation_id, sent_at, id
  ),
  con_respuesta as (
    select distinct conversation_id from messages
    where company_id = p_company_id and direction = 'outbound'
  ),
  inicios as (
    select m.*, (cr.conversation_id is not null) as alguna_respuesta
    from m left join con_respuesta cr on cr.conversation_id = m.conversation_id
    where m.direction = 'inbound' and (m.previo is null or m.previo = 'outbound')
      and m.sent_at >= now() - make_interval(days => v_dias)
  ),
  pares as (
    select i.channel, i.sent_at as recibido, i.sig_salida as respondido, s.sender_type as quien,
           extract(epoch from (i.sig_salida - i.sent_at)) / 60.0 as minutos
    from inicios i
    left join salidas s on s.conversation_id = i.conversation_id and s.sent_at = i.sig_salida
    -- Sin respuesta: no cuenta si tiene menos de 1 h, si es despedida
    -- ("gracias", "ok"…) o si la conversación no tiene NINGUNA
    -- respuesta registrada en MAHP (v44).
    where i.sig_salida is not null
       or (i.sent_at < now() - interval '1 hour' and not i.cierre and i.alguna_respuesta)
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
    where sent_at >= now() - make_interval(days => v_dias)
    group by grouping sets ((channel), ())
  ),
  horas as (
    select extract(hour from recibido at time zone 'America/Mexico_City')::int as hora,
           count(*) as recibidos,
           count(*) filter (where minutos < 10) as en_10min
    from pares group by 1
  )
  select json_build_object(
    'dias', v_dias,
    'calculado', now(),
    'conversaciones_sin_respuesta_registrada', (select count(distinct conversation_id) from inicios where not alguna_respuesta),
    'despedidas_sin_respuesta', (select count(*) from inicios where cierre and sig_salida is null),
    'redes', (select coalesce(json_agg(json_build_object(
        'red', r.red, 'recibidos', r.recibidos, 'respondidos', r.respondidos,
        'en_10min', r.en_10min, 'en_1h', r.en_1h, 'en_24h', r.en_24h, 'mediana_min', r.mediana_min,
        'por_ia', r.por_ia, 'por_equipo', r.por_equipo,
        'mediana_ia_min', r.mediana_ia_min, 'mediana_equipo_min', r.mediana_equipo_min,
        'mensajes_entrantes', coalesce(x.entrantes, 0), 'respuestas_ia', coalesce(x.salientes_ia, 0))), '[]'::json)
      from resumen r left join mensajes x on x.red = r.red),
    'horas', (select coalesce(json_agg(json_build_object('hora', hora, 'recibidos', recibidos, 'en_10min', en_10min) order by hora), '[]'::json) from horas)
  ) into v_res;
  return v_res;
end $$;

revoke execute on function message_response_stats(bigint, int) from public, anon;
grant execute on function message_response_stats(bigint, int) to authenticated;

select json_build_object(
  'funcion', (select prosecdef from pg_proc where proname = 'message_response_stats'),
  'indices', (select json_agg(indexname) from pg_indexes where indexname in ('messages_company_sent_idx','messages_conversation_sent_idx'))
);
