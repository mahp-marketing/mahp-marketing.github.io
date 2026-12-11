-- ============================================================
-- MAHP — Esquema v71: el director tiene las funciones del administrador
-- ============================================================
-- Pedido del PO (2026-12-11):
--   * El director puede hacer lo mismo que el administrador de la empresa,
--     EXCEPTO (solo administrador; el director las ve pero no las edita):
--       - metas de seguidores (follower_goals),
--       - conectar / desconectar / reconectar las cuentas de Meta
--         (meta-oauth, verificar conexión, cuenta publicitaria de meta-ads),
--       - aceptar o retirar los términos de la comunidad MAHP,
--       - envío automático de la IA (ai_set_mode, reanudar la pausa).
--   * Jerarquía para invitar y dar de baja (organigrama):
--       super_admin  → a todos
--       company_admin → a directores y colaboradores (no a otros admins)
--       director      → solo a colaboradores
--       collaborator  → a nadie
--     Cierra además un hueco previo: apply_invite reasigna el rol de una
--     membresía existente, así que invitar el correo de alguien de mayor
--     rango le cambiaba el rol. Ahora esa invitación se rechaza.
-- ============================================================

-- 1. Jerarquía ------------------------------------------------------
-- ¿El usuario actual puede gestionar (invitar, dar de baja, cancelar
-- invitación) a alguien con ese rol en su empresa?
create or replace function puede_gestionar_rol(p_role text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case my_role()
    when 'super_admin'   then true
    when 'company_admin' then p_role in ('director', 'collaborator')
    when 'director'      then p_role = 'collaborator'
    else false
  end;
$$;
revoke all on function puede_gestionar_rol(text) from public, anon;
grant execute on function puede_gestionar_rol(text) to authenticated;

-- Una invitación no puede tocar a quien ya tiene en la empresa un rol
-- que el usuario actual no gestiona (apply_invite le cambiaría el rol).
create or replace function invite_email_gestionable(p_company_id bigint, p_email text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1
    from company_memberships m
    join auth.users u on u.id = m.user_id
    where m.company_id = p_company_id
      and lower(u.email) = lower(btrim(p_email))
      and not puede_gestionar_rol(m.role)
  );
$$;
revoke all on function invite_email_gestionable(bigint, text) from public, anon;
grant execute on function invite_email_gestionable(bigint, text) to authenticated;

alter policy "invites_insert" on invites
  with check (
    my_role() = 'super_admin'
    or (company_id = my_company_id()
        and my_role() in ('company_admin', 'director')
        and role in ('director', 'collaborator')
        and puede_gestionar_rol(role)
        and invite_email_gestionable(company_id, email))
  );

alter policy "invites_delete" on invites
  using (
    my_role() = 'super_admin'
    or (company_id = my_company_id() and puede_gestionar_rol(role))
  );

-- USING revisa el rol actual de la membresía; WITH CHECK el rol nuevo
-- (nadie sube a alguien a un rango que no gestiona).
alter policy "memberships_update" on company_memberships
  using (
    my_role() = 'super_admin'
    or (company_id = my_company_id() and user_id <> auth.uid() and puede_gestionar_rol(role))
  )
  with check (
    my_role() = 'super_admin'
    or (company_id = my_company_id() and user_id <> auth.uid() and puede_gestionar_rol(role))
  );

-- 2. El director con las funciones del administrador --------------------
alter policy "actividades_insert" on actividades
  with check (my_role() = 'super_admin' or (my_role() in ('company_admin', 'director') and company_id = my_company_id()));
alter policy "actividades_update" on actividades
  using      (my_role() = 'super_admin' or (my_role() in ('company_admin', 'director') and company_id = my_company_id()))
  with check (my_role() = 'super_admin' or (my_role() in ('company_admin', 'director') and company_id = my_company_id()));

alter policy "activity_updates_insert" on activity_updates
  with check (
    my_role() = 'super_admin'
    or (my_role() in ('company_admin', 'director') and exists (
          select 1 from actividades a where a.id = activity_updates.activity_id and a.company_id = my_company_id()))
    or (my_role() = 'collaborator' and exists (
          select 1 from actividades a where a.id = activity_updates.activity_id and a.assigned_to = auth.uid()))
  );

alter policy "evidencias_insert" on evidencias
  with check (
    my_role() = 'super_admin'
    or (my_role() in ('company_admin', 'director') and company_id = my_company_id())
    or (my_role() = 'collaborator' and company_id = my_company_id() and exists (
          select 1 from actividades a where a.id = evidencias.activity_id and a.assigned_to = auth.uid()))
  );

alter policy "ai_assistants_update" on ai_assistants
  using      (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin', 'director')))
  with check (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin', 'director')));

alter policy "campaign_research_select" on campaign_research
  using (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin', 'director')));

alter policy "campaigns_write" on campaigns
  using      (my_role() = 'super_admin' or (my_role() in ('company_admin', 'director') and company_id = my_company_id()))
  with check (my_role() = 'super_admin' or (my_role() in ('company_admin', 'director') and company_id = my_company_id()));

alter policy "content_settings_insert" on content_hub_settings
  with check (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin', 'director')));
alter policy "content_settings_update" on content_hub_settings
  using      (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin', 'director')))
  with check (my_role() = 'super_admin' or (company_id = my_company_id() and my_role() in ('company_admin', 'director')));

alter policy "kpis_write" on kpis
  using      (my_role() = 'super_admin' or (my_role() in ('company_admin', 'director') and company_id = my_company_id()))
  with check (my_role() = 'super_admin' or (my_role() in ('company_admin', 'director') and company_id = my_company_id()));

-- Canales para contar seguidores (no es conectar cuentas de Meta).
alter policy "channels_write" on social_channels
  using      (my_role() = 'super_admin' or (my_role() in ('company_admin', 'director') and company_id = my_company_id()))
  with check (my_role() = 'super_admin' or (my_role() in ('company_admin', 'director') and company_id = my_company_id()));

alter policy "strategies_write" on strategies
  using      (my_role() = 'super_admin' or (my_role() in ('company_admin', 'director') and company_id = my_company_id()))
  with check (my_role() = 'super_admin' or (my_role() in ('company_admin', 'director') and company_id = my_company_id()));

create or replace function soft_delete_actividades(p_ids bigint[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if my_role() = 'super_admin' then
    update actividades set deleted_at = now() where id = any(p_ids);
  elsif my_role() in ('company_admin', 'director') then
    update actividades set deleted_at = now()
    where id = any(p_ids) and company_id = my_company_id();
  else
    raise exception 'No autorizado';
  end if;
end;
$$;

create or replace function set_company_industry(p_company_id bigint, p_industry text, p_other text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (my_role() = 'super_admin' or (my_company_id() = p_company_id and my_role() in ('company_admin', 'director'))) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if p_industry = 'otro' and (p_other is null or char_length(btrim(p_other)) < 2) then
    raise exception 'Escribe la categoría de tu negocio' using errcode = '22023';
  end if;
  update companies
     set industry = p_industry,
         industry_other = case when p_industry = 'otro' then left(btrim(regexp_replace(p_other, '\s+', ' ', 'g')), 60) else null end
   where id = p_company_id;
end $$;

create or replace function set_company_location(p_company_id bigint, p_city text, p_state text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (my_role() = 'super_admin' or (my_company_id() = p_company_id and my_role() in ('company_admin', 'director'))) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  update companies set city = nullif(initcap(trim(p_city)), ''), state = nullif(trim(p_state), '') where id = p_company_id;
end $$;

-- 3. Solo administrador ----------------------------------------------
-- Metas de seguidores: antes el director también las editaba.
alter policy "follower_goals_insert" on follower_goals
  with check (my_role() = 'super_admin' or (my_role() = 'company_admin' and company_id = my_company_id()));
alter policy "follower_goals_update" on follower_goals
  using      (my_role() = 'super_admin' or (my_role() = 'company_admin' and company_id = my_company_id()))
  with check (my_role() = 'super_admin' or (my_role() = 'company_admin' and company_id = my_company_id()));
alter policy "follower_goals_delete" on follower_goals
  using (my_role() = 'super_admin' or (my_role() = 'company_admin' and company_id = my_company_id()));
-- Sin cambios (ya eran solo del administrador): conexiones de Meta
-- (meta-oauth), accept_platform_terms / leave_platform_terms, ai_set_mode y reanudar
-- ai_set_auto_pause.

select 'v71 ok' as resultado,
  (select count(*) from pg_policies where schemaname = 'public'
     and policyname in ('actividades_insert','actividades_update','activity_updates_insert','evidencias_insert','ai_assistants_update',
                        'campaign_research_select','campaigns_write','content_settings_insert','content_settings_update','kpis_write','channels_write',
                        'strategies_write','invites_insert','invites_delete','memberships_update')
     and (coalesce(qual,'') || coalesce(with_check,'')) ~ '(director|puede_gestionar_rol)') as politicas_con_director;
