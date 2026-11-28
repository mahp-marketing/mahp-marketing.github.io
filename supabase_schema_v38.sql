-- ============================================================
-- MAHP — Esquema v38: actividades de equipo (sin asignar)
-- ============================================================
-- Decisión del PO, 2026-11-28:
--   Una actividad SIN persona asignada (assigned_to is null) es del
--   equipo: todos los colaboradores de la empresa la ven en su
--   calendario y en "Mis tareas", cualquiera reporta avance, sube
--   evidencia o la marca como completada. Al completarse desaparece
--   para todos. Las actividades asignadas siguen siendo solo de esa
--   persona (sin cambios).
--   Puntos de "tarea completada": para la asignada, la persona
--   asignada (como antes); para la de equipo, quien la completa.
--
--   1. actividades.completed_by: quién la marcó como completada
--      (lo pone un trigger con auth.uid(); el cliente no lo escribe).
--   2. RLS: select / update / avance / evidencia para colaboradores
--      sobre las actividades sin asignar de su empresa. Un
--      colaborador no puede asignársela (with check assigned_to null).
--   3. award_tarea_completada: usuario = coalesce(asignado, quien
--      la completó).
-- ============================================================

-- 1. Quién la completó
alter table actividades
  add column if not exists completed_by uuid references profiles(id) on delete set null;

create or replace function set_actividad_completed_by()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'completada' and (tg_op = 'INSERT' or old.status is distinct from 'completada') then
    new.completed_by := coalesce(auth.uid(), new.completed_by);
  elsif new.status is distinct from 'completada' then
    new.completed_by := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_actividad_completed_by on actividades;
create trigger trg_actividad_completed_by
  before insert or update of status on actividades
  for each row execute function set_actividad_completed_by();

-- 2. RLS (las políticas permisivas se suman con OR a las de v2)
drop policy if exists "actividades_select_equipo" on actividades;
create policy "actividades_select_equipo" on actividades
  for select to authenticated
  using (deleted_at is null and my_role() = 'collaborator'
         and company_id = my_company_id() and assigned_to is null);

drop policy if exists "actividades_update_equipo" on actividades;
create policy "actividades_update_equipo" on actividades
  for update to authenticated
  using (my_role() = 'collaborator' and company_id = my_company_id() and assigned_to is null)
  with check (my_role() = 'collaborator' and company_id = my_company_id() and assigned_to is null);

drop policy if exists "activity_updates_insert_equipo" on activity_updates;
create policy "activity_updates_insert_equipo" on activity_updates
  for insert to authenticated
  with check (my_role() = 'collaborator' and exists (
    select 1 from actividades a
    where a.id = activity_updates.activity_id
      and a.company_id = my_company_id() and a.assigned_to is null));

drop policy if exists "evidencias_insert_equipo" on evidencias;
create policy "evidencias_insert_equipo" on evidencias
  for insert to authenticated
  with check (my_role() = 'collaborator' and company_id = my_company_id() and exists (
    select 1 from actividades a
    where a.id = evidencias.activity_id
      and a.company_id = my_company_id() and a.assigned_to is null));

-- 4. Bug previo: un colaborador reportaba 100% y la actividad seguía
--    "pendiente". sync_activity_progress (security definer) actualiza
--    status/progress_pct, pero lock_campos_actividad_colaborador (v10)
--    los revertía porque my_role() sigue siendo 'collaborator' dentro
--    del trigger. Ahora sync marca la transacción y el candado deja
--    pasar SOLO ese cambio. El candado también protege completed_by.
create or replace function sync_activity_progress()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('mahp.sync_progress', 'on', true);
  update actividades
  set progress_pct = new.progress_pct,
      status = case when new.progress_pct >= 100 then 'completada' else 'en_progreso' end
  where id = new.activity_id;
  perform set_config('mahp.sync_progress', 'off', true);
  return new;
end;
$$;

create or replace function lock_campos_actividad_colaborador()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sync boolean := coalesce(current_setting('mahp.sync_progress', true), 'off') = 'on';
begin
  if my_role() = 'collaborator' then
    new.company_id   := old.company_id;
    new.assigned_to  := old.assigned_to;
    new.campaign_id  := old.campaign_id;
    new.deleted_at   := old.deleted_at;
    if not v_sync then
      new.progress_pct := old.progress_pct;
      new.status       := old.status;
      new.completed_by := old.completed_by;
    end if;
  end if;
  return new;
end;
$$;

-- 3. Puntos: asignado o, si es de equipo, quien la completó
create or replace function award_tarea_completada()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := coalesce(new.assigned_to, new.completed_by);
begin
  if new.status = 'completada'
     and (old.status is null or old.status <> 'completada')
     and v_user is not null then

    insert into points_log (company_id, user_id, action, points, activity_id, campaign_id)
    values (new.company_id, v_user, 'tarea_completada', 50, new.id, new.campaign_id);

    if new.fecha >= current_date then
      insert into points_log (company_id, user_id, action, points, activity_id, campaign_id)
      values (new.company_id, v_user, 'completada_antes_fecha', 20, new.id, new.campaign_id);
    end if;
  end if;
  return new;
end;
$$;
