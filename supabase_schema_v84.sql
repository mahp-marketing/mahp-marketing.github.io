-- ============================================================
-- MAHP — Esquema v84: conversaciones recibidas y resueltas por la IA
-- ============================================================
-- Amplía message_response_timeseries (v46) para el panel "Seguimiento de
-- respuestas". En `actual` y `anterior` agrega:
--   * resueltas_ia: conversaciones con mensajes del cliente en el periodo
--     donde la IA contestó al menos una vez, nadie del equipo respondió y
--     la IA no envió el mensaje de transferencia (PO 2026-12-27).
--   * atendidas_equipo: las que tuvieron al menos una respuesta del equipo.
--   * transferidas: las que la IA transfirió a una persona.
-- Las transferencias se leen de audit_log ('ai_escalada', que registra
-- meta-webhook con target_id = id de la conversación), porque
-- conversations.ai_paused se limpia al marcarla resuelta.
-- `conversaciones` (ya existía) es el total de conversaciones recibidas.
--
-- Periodo por fechas y horas (PO 2026-12-27): nuevos parámetros opcionales
-- p_desde / p_hasta (timestamptz). Si llegan, el periodo es [p_desde,
-- p_hasta] (hasta no pasa de ahora; máximo 180 días, como p_days) y el periodo
-- anterior es el de igual duración justo antes. Sin ellos se usa p_days
-- como siempre. Los mensajes posteriores a p_hasta no cuentan, salvo como
-- respuesta (dentro de 24 h) a un mensaje del periodo.
-- Se borra la firma de 4 parámetros para que no haya dos versiones.
-- Todo lo demás es idéntico a v46. Solo lectura; misma autorización.
-- Requiere v46. Seguro de correr más de una vez.
-- ============================================================

-- Índice para contar transferencias por empresa y fecha sin recorrer
-- todo audit_log (authenticated tiene ~8 s de límite por consulta).
create index if not exists audit_log_company_action_created_idx
  on audit_log (company_id, action, created_at);

drop function if exists message_response_timeseries(bigint, int, text, text);

create or replace function message_response_timeseries(
  p_company_id bigint, p_days int default 30, p_granularity text default 'dia', p_channel text default null,
  p_desde timestamptz default null, p_hasta timestamptz default null)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_dias int := least(greatest(coalesce(p_days, 30), 1), 180);
  v_gran text := case when p_granularity in ('dia','semana','mes') then p_granularity else 'dia' end;
  v_red text := case when p_channel in ('facebook','instagram') then p_channel else null end;
  v_fin timestamptz := least(coalesce(p_hasta, now()), now());
  v_ini timestamptz := coalesce(p_desde, v_fin - make_interval(days => v_dias));
  v_ini_prev timestamptz;
  v_res json;
begin
  if not (my_role() = 'super_admin' or my_company_id() = p_company_id) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if v_ini > v_fin then v_ini := v_fin - interval '1 hour'; end if;
  if v_fin - v_ini > interval '180 days' then v_ini := v_fin - interval '180 days'; end if;
  v_ini_prev := v_ini - (v_fin - v_ini);

  with promos as (
    -- Mensajes de promociones masivas: no son respuestas.
    select distinct m.id
    from promo_broadcasts b
    join messages m on m.company_id = b.company_id and m.direction = 'outbound' and m.content = b.message
      and m.sent_at between b.created_at and coalesce(b.finished_at, b.created_at + interval '1 hour')
    where b.company_id = p_company_id and b.created_at >= v_ini_prev - interval '2 days'
  ),
  m as (
    select msg.id, msg.conversation_id, msg.direction, msg.sender_type, msg.sent_at, c.channel,
           (msg.direction = 'inbound' and char_length(coalesce(msg.content, '')) <= 60 and position('?' in coalesce(msg.content, '')) = 0
            and coalesce(msg.content, '') ~* '(gracias|^\s*ok|okey|okay|perfecto|de acuerdo|excelente|genial|listo|vale|sale|👍|🙏|☺️)') as cierre,
           lag(msg.direction) over w as previo,
           min(msg.sent_at) filter (where msg.direction = 'outbound')
             over (partition by msg.conversation_id order by msg.sent_at, msg.id rows between current row and unbounded following) as sig_salida
    from messages msg
    join conversations c on c.id = msg.conversation_id
    where msg.company_id = p_company_id
      and (v_red is null or c.channel = v_red)
      and not coalesce(msg.legacy_ai_suggestion, false)
      and msg.sent_at >= v_ini_prev - interval '2 days'
      and msg.sent_at <= v_fin + interval '24 hours'   -- v84: solo lo necesario para ver respuestas a tiempo
      and msg.id not in (select id from promos)
    window w as (partition by msg.conversation_id order by msg.sent_at, msg.id)
  ),
  salidas as (
    select distinct on (conversation_id, sent_at) conversation_id, sent_at, sender_type
    from m where direction = 'outbound' order by conversation_id, sent_at, id
  ),
  con_respuesta as (
    select distinct conversation_id from messages where company_id = p_company_id and direction = 'outbound'
  ),
  -- Una salida cuenta como respuesta solo si llega dentro de 24 h (la
  -- ventana de Meta); después ya no es respuesta sino el negocio
  -- escribiendo de nuevo, y el mensaje cuenta como "sin respuesta a tiempo".
  inicios as (
    select i.*, (cr.conversation_id is not null) as alguna_respuesta,
           (i.sig_salida is not null and i.sig_salida - i.sent_at <= interval '24 hours') as a_tiempo
    from m i
    left join con_respuesta cr on cr.conversation_id = i.conversation_id
    where i.direction = 'inbound' and (i.previo is null or i.previo = 'outbound')
      and i.sent_at >= v_ini_prev and i.sent_at <= v_fin
  ),
  pares as (
    select i.conversation_id, i.sent_at as recibido,
           (i.sent_at at time zone 'America/Mexico_City') as local,
           case when i.a_tiempo then s.sender_type end as quien,
           case when i.a_tiempo then i.sig_salida end as respondido,
           case when i.a_tiempo then extract(epoch from (i.sig_salida - i.sent_at)) / 60.0 end as minutos,
           (i.sent_at >= v_ini) as actual
    from inicios i
    left join salidas s on s.conversation_id = i.conversation_id and s.sent_at = i.sig_salida
    where i.a_tiempo
       or (i.sent_at < v_fin - interval '1 hour' and not i.cierre and i.alguna_respuesta)
  ),
  -- Conteos de mensajes (no de "mensajes recibidos" agrupados).
  msgs as (
    select (sent_at >= v_ini) as actual, (sent_at at time zone 'America/Mexico_City') as local,
           conversation_id, direction, sender_type
    from m where sent_at >= v_ini_prev and sent_at <= v_fin
  ),
  resumen as (
    select p.actual,
           count(*) as recibidos, count(p.respondido) as respondidos,
           round(avg(p.minutos)::numeric, 1) as promedio_min,
           round((percentile_cont(0.5) within group (order by p.minutos))::numeric, 1) as mediana_min,
           count(*) filter (where p.minutos < 10) as en_10min,
           count(*) filter (where p.minutos < 60) as en_1h,
           count(*) filter (where p.quien = 'ia') as por_ia,
           count(*) filter (where p.quien is not null and p.quien <> 'ia') as por_equipo,
           round(avg(p.minutos) filter (where p.quien = 'ia')::numeric, 1) as promedio_ia_min,
           round(avg(p.minutos) filter (where p.quien is not null and p.quien <> 'ia')::numeric, 1) as promedio_equipo_min
    from pares p group by p.actual
  ),
  resumen_msgs as (
    select actual,
           count(*) filter (where direction = 'inbound') as mensajes_entrantes,
           count(*) filter (where direction = 'outbound' and sender_type = 'ia') as respuestas_ia,
           count(distinct conversation_id) filter (where direction = 'inbound') as conversaciones
    from msgs group by actual
  ),
  -- v84: conversaciones con mensajes del cliente en el periodo y cuántas
  -- resolvió la IA sola: la IA contestó al menos una vez, nadie del equipo
  -- respondió y la IA no transfirió (sin 'ai_escalada' en audit_log).
  conv_periodo as (
    select actual, conversation_id,
           bool_or(direction = 'inbound') as con_cliente,
           bool_or(direction = 'outbound' and sender_type = 'ia') as con_ia,
           bool_or(direction = 'outbound' and coalesce(sender_type, '') <> 'ia') as con_equipo
    from msgs group by actual, conversation_id
  ),
  escaladas as (
    select distinct (a.created_at >= v_ini) as actual, a.target_id
    from audit_log a
    where a.company_id = p_company_id and a.action = 'ai_escalada' and a.created_at >= v_ini_prev and a.created_at <= v_fin
  ),
  resueltas as (
    select c.actual,
           count(*) filter (where c.con_ia and not c.con_equipo and e.target_id is null) as resueltas_ia,
           count(*) filter (where c.con_equipo) as atendidas_equipo,
           count(*) filter (where e.target_id is not null) as transferidas
    from conv_periodo c
    left join escaladas e on e.actual = c.actual and e.target_id = c.conversation_id::text
    where c.con_cliente
    group by c.actual
  ),
  periodos as (
    select date_trunc(case v_gran when 'dia' then 'day' when 'semana' then 'week' else 'month' end, p.local)::date as periodo,
           count(*) as recibidos, count(p.respondido) as respondidos,
           round(avg(p.minutos)::numeric, 1) as promedio_min,
           round((percentile_cont(0.5) within group (order by p.minutos))::numeric, 1) as mediana_min,
           count(*) filter (where p.minutos < 10) as en_10min,
           count(*) filter (where p.minutos < 60) as en_1h,
           count(*) filter (where p.quien = 'ia') as por_ia
    from pares p where p.actual group by 1
  ),
  periodos_msgs as (
    select date_trunc(case v_gran when 'dia' then 'day' when 'semana' then 'week' else 'month' end, local)::date as periodo,
           count(*) filter (where direction = 'inbound') as mensajes_entrantes,
           count(*) filter (where direction = 'outbound' and sender_type = 'ia') as respuestas_ia,
           count(distinct conversation_id) filter (where direction = 'inbound') as conversaciones
    from msgs where actual group by 1
  ),
  semana as (
    select (extract(isodow from local) >= 6) as fin_de_semana,
           count(*) as recibidos, count(*) filter (where minutos < 10) as en_10min,
           count(*) filter (where minutos < 60) as en_1h, round(avg(minutos)::numeric, 1) as promedio_min
    from pares where actual group by 1
  ),
  horas as (
    select extract(hour from local)::int as hora, count(*) as recibidos, count(*) filter (where minutos < 10) as en_10min
    from pares where actual group by 1
  ),
  pendientes as (
    select count(*) as n from (
      select distinct on (msg.conversation_id) msg.conversation_id, msg.direction, msg.sent_at, c.status
      from messages msg join conversations c on c.id = msg.conversation_id
      where msg.company_id = p_company_id and (v_red is null or c.channel = v_red)
        and not coalesce(msg.legacy_ai_suggestion, false) and msg.sent_at >= now() - interval '30 days'
      order by msg.conversation_id, msg.sent_at desc, msg.id desc
    ) u
    where u.direction = 'inbound' and u.status <> 'resuelto' and u.sent_at < now() - interval '24 hours'
      and u.conversation_id in (select conversation_id from con_respuesta)
  )
  select json_build_object(
    'dias', v_dias, 'desde', v_ini, 'hasta', v_fin, 'granularidad', v_gran, 'red', coalesce(v_red, 'total'), 'calculado', now(),
    'actual', (select row_to_json(x) from (select r.*, coalesce(rm.mensajes_entrantes, 0) mensajes_entrantes,
                 coalesce(rm.respuestas_ia, 0) respuestas_ia, coalesce(rm.conversaciones, 0) conversaciones,
                 coalesce(rv.resueltas_ia, 0) resueltas_ia, coalesce(rv.atendidas_equipo, 0) atendidas_equipo,
                 coalesce(rv.transferidas, 0) transferidas
               from resumen r left join resumen_msgs rm on rm.actual = r.actual
               left join resueltas rv on rv.actual = r.actual where r.actual) x),
    'anterior', (select row_to_json(x) from (select r.*, coalesce(rm.mensajes_entrantes, 0) mensajes_entrantes,
                 coalesce(rm.respuestas_ia, 0) respuestas_ia, coalesce(rm.conversaciones, 0) conversaciones,
                 coalesce(rv.resueltas_ia, 0) resueltas_ia, coalesce(rv.atendidas_equipo, 0) atendidas_equipo,
                 coalesce(rv.transferidas, 0) transferidas
               from resumen r left join resumen_msgs rm on rm.actual = r.actual
               left join resueltas rv on rv.actual = r.actual where not r.actual) x),
    'serie', (select coalesce(json_agg(row_to_json(x) order by x.periodo), '[]'::json) from (
               select coalesce(p.periodo, pm.periodo) periodo, coalesce(p.recibidos, 0) recibidos, coalesce(p.respondidos, 0) respondidos,
                      p.promedio_min, p.mediana_min, coalesce(p.en_10min, 0) en_10min, coalesce(p.en_1h, 0) en_1h, coalesce(p.por_ia, 0) por_ia,
                      coalesce(pm.mensajes_entrantes, 0) mensajes_entrantes, coalesce(pm.respuestas_ia, 0) respuestas_ia,
                      coalesce(pm.conversaciones, 0) conversaciones
               from periodos p full join periodos_msgs pm on pm.periodo = p.periodo) x),
    'semana', (select coalesce(json_agg(row_to_json(s)), '[]'::json) from semana s),
    'horas', (select coalesce(json_agg(row_to_json(h) order by h.hora), '[]'::json) from horas h),
    'pendientes_24h', (select n from pendientes)
  ) into v_res;
  return v_res;
end $$;

revoke execute on function message_response_timeseries(bigint, int, text, text, timestamptz, timestamptz) from public, anon;
grant execute on function message_response_timeseries(bigint, int, text, text, timestamptz, timestamptz) to authenticated;

-- Verificación: debe mostrar resueltas_ia, atendidas_equipo y transferidas.
select json_build_object('funcion', (select prosecdef from pg_proc where proname = 'message_response_timeseries'),
                         'indice', (select count(*) from pg_indexes where indexname = 'audit_log_company_action_created_idx'));
