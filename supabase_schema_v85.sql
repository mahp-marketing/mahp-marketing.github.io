-- ============================================================
-- MAHP — Esquema v85: análisis de transferencias de la IA
-- ============================================================
-- Cada empresa analiza por separado por qué su IA transfirió
-- conversaciones a una persona en la última semana. La Edge Function
-- ia-transferencias lee audit_log ('ai_escalada') + la pregunta del
-- cliente, le pide a Claude patrones y 3 soluciones y guarda aquí el
-- resultado. La empresa elige una solución y se aplica con
-- aplicar_solucion_transferencias().
--
-- Decisiones del PO (2026-12-27):
--   * administrador y director generan y ven; solo el administrador
--     aplica (como el envío automático de la IA);
--   * aplicar crea BORRADORES en knowledge_entries con la pregunta que
--     la empresa debe contestar (la IA solo usa lo publicado, v31) y
--     ajusta la confianza mínima si la solución lo pide;
--   * la confianza nunca baja de 0.60 ni más de 0.10 de una vez;
--   * análisis a pedido (botón), sobre la última semana; máximo 3 por
--     empresa al día (lo cuenta la Edge Function con esta tabla).
-- Ningún dato de una empresa se mezcla con otra: RLS por company_id y
-- la función valida que el análisis sea de la empresa de quien aplica.
-- Requiere v31. Seguro de correr más de una vez.
-- ============================================================

create table if not exists ai_handoff_analyses (
  id                   bigint generated always as identity primary key,
  company_id           bigint not null references companies(id) on delete cascade,
  created_by           uuid references profiles(id) on delete set null,
  created_at           timestamptz not null default now(),
  desde                timestamptz not null,
  hasta                timestamptz not null,
  status               text not null default 'generando' check (status in ('generando', 'lista', 'fallida')),
  total                int not null default 0,          -- transferencias en el periodo
  conversaciones       int not null default 0,          -- conversaciones distintas transferidas
  por_categoria        jsonb,                           -- {tecnica, confianza, sin_informacion, requiere_persona, otro}
  confianza_actual     numeric(3,2),
  resultado            jsonb,                           -- {resumen, patrones[], soluciones[3]}
  error                text,
  aplicada_solucion    int check (aplicada_solucion between 0 and 2),
  aplicada_por         uuid references profiles(id) on delete set null,
  aplicada_at          timestamptz,
  aplicada_detalle     jsonb
);
create index if not exists ai_handoff_analyses_company_idx on ai_handoff_analyses (company_id, created_at desc);

alter table ai_handoff_analyses enable row level security;

drop policy if exists "ai_handoff_analyses_select" on ai_handoff_analyses;
create policy "ai_handoff_analyses_select" on ai_handoff_analyses for select to authenticated
  using (my_role() = 'super_admin'
         or (company_id = my_company_id() and my_role() in ('company_admin', 'director')));
-- Sin políticas de insert/update/delete: escribe la Edge Function
-- (service_role) y aplicar_solucion_transferencias (security definer).

-- ── Consumo de IA: nuevo caso de uso 'transferencias' ───────────
-- Se suma a la lista vigente (otras versiones agregan casos; no se
-- reescribe a mano para no borrar ninguno).
do $$
declare v text[];
begin
  select array_agg(m[1]) into v
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') m
  where c.conname = 'ai_usage_use_case_check';
  if v is not null and not ('transferencias' = any (v)) then
    v := v || 'transferencias'::text;
    alter table ai_usage drop constraint ai_usage_use_case_check;
    execute format('alter table ai_usage add constraint ai_usage_use_case_check check (use_case = any (%L::text[]))', v);
  end if;
end $$;

-- ── Aplicar una solución ────────────────────────────────────────
create or replace function aplicar_solucion_transferencias(p_analisis_id bigint, p_indice int)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  a ai_handoff_analyses%rowtype;
  sol jsonb;
  acc jsonb;
  v_borradores int := 0;
  v_omitidos int := 0;
  v_conf_antes numeric(3,2);
  v_conf_despues numeric(3,2);
  v_valor numeric;
  v_titulo text;
  v_detalle jsonb;
begin
  select * into a from ai_handoff_analyses where id = p_analisis_id for update;
  if not found then raise exception 'Análisis no encontrado' using errcode = 'P0002'; end if;
  -- Solo el administrador de ESA empresa (o super_admin).
  if not (my_role() = 'super_admin' or (my_role() = 'company_admin' and my_company_id() = a.company_id)) then
    raise exception 'Solo el administrador de la empresa puede aplicar una solución' using errcode = '42501';
  end if;
  if a.status <> 'lista' then raise exception 'El análisis no está listo' using errcode = '22023'; end if;
  if a.aplicada_solucion is not null then raise exception 'Ya se aplicó una solución de este análisis' using errcode = '22023'; end if;
  if p_indice not between 0 and 2 then raise exception 'Solución inválida' using errcode = '22023'; end if;
  sol := a.resultado -> 'soluciones' -> p_indice;
  if sol is null then raise exception 'Solución inválida' using errcode = '22023'; end if;

  select min_confidence into v_conf_antes from ai_assistants where company_id = a.company_id for update;
  v_conf_despues := v_conf_antes;

  for acc in select * from jsonb_array_elements(coalesce(sol -> 'acciones', '[]'::jsonb)) loop
    if acc ->> 'tipo' = 'borrador' then
      v_titulo := left(btrim(acc ->> 'titulo'), 200);
      if coalesce(acc ->> 'kind', '') not in ('negocio','horario','producto','servicio','promocion','faq','politica')
         or char_length(coalesce(v_titulo, '')) < 2
         or exists (select 1 from knowledge_entries k where k.company_id = a.company_id and k.deleted_at is null
                    and lower(btrim(k.title)) = lower(v_titulo)) then
        v_omitidos := v_omitidos + 1;
        continue;
      end if;
      insert into knowledge_entries (company_id, kind, title, body, status, created_by, updated_by)
      values (a.company_id, acc ->> 'kind', v_titulo,
              left('PENDIENTE DE COMPLETAR (análisis de transferencias de la IA). Contesta: '
                   || coalesce(btrim(acc ->> 'pregunta'), v_titulo)
                   || E'\nReemplaza este texto con la respuesta real y publícala para que la IA la use.', 3000),
              'borrador', auth.uid(), auth.uid());
      v_borradores := v_borradores + 1;
    elsif acc ->> 'tipo' = 'confianza' and v_conf_antes is not null then
      v_valor := (acc ->> 'valor')::numeric;
      -- Mismo tope que la validación de la Edge Function: piso 0.60 y
      -- como mucho 0.10 menos que la confianza ACTUAL.
      v_valor := round(least(v_conf_antes, greatest(0.60, v_conf_antes - 0.10, v_valor)), 2);
      if v_valor < v_conf_despues then v_conf_despues := v_valor; end if;
    end if;
  end loop;

  if v_conf_despues is distinct from v_conf_antes then
    update ai_assistants set min_confidence = v_conf_despues, updated_by = auth.uid(), updated_at = now()
     where company_id = a.company_id;
  end if;

  v_detalle := jsonb_build_object('borradores', v_borradores, 'omitidos', v_omitidos,
                                  'confianza_antes', v_conf_antes, 'confianza_despues', v_conf_despues);
  update ai_handoff_analyses
     set aplicada_solucion = p_indice, aplicada_por = auth.uid(), aplicada_at = now(), aplicada_detalle = v_detalle
   where id = a.id;

  insert into audit_log (actor_id, company_id, action, target_type, target_id, details)
  values (auth.uid(), a.company_id, 'ia_transferencias_solucion', 'ai_handoff_analyses', a.id::text,
          v_detalle || jsonb_build_object('solucion', p_indice, 'titulo', sol ->> 'titulo'));
  return v_detalle::json;
end $$;

revoke execute on function aplicar_solucion_transferencias(bigint, int) from public, anon;
grant execute on function aplicar_solucion_transferencias(bigint, int) to authenticated;

-- Verificación
select json_build_object(
  'tabla', (select count(*) from information_schema.tables where table_name = 'ai_handoff_analyses'),
  'rls', (select relrowsecurity from pg_class where relname = 'ai_handoff_analyses'),
  'funcion', (select prosecdef from pg_proc where proname = 'aplicar_solucion_transferencias'));
