-- ============================================================
-- MAHP — Esquema v48: dejar de participar en la comunidad MAHP
-- ============================================================
-- Punto 9 de los términos de la comunidad (versión 2026-12, aprobados
-- por el PO el 2026-12-01): la empresa puede dejar de participar en
-- cualquier momento y su contenido deja de mostrarse a más tardar en
-- 24 h. Aquí se hace de inmediato:
--   leave_platform_terms() — solo company_admin: borra la aceptación de
--   su empresa, quita sus piezas de la caché del ranking
--   (inspiration_items) y lo registra en audit_log. Puede volver a
--   participar aceptando de nuevo.
-- Requiere v47.
-- ============================================================

create or replace function leave_platform_terms()
returns void language plpgsql security definer set search_path = public as $$
declare v_company bigint := my_company_id();
begin
  if v_company is null or my_role() <> 'company_admin' then
    raise exception 'Solo el administrador de la empresa puede dejar de participar' using errcode = '42501';
  end if;
  delete from company_terms_acceptance where company_id = v_company;
  delete from inspiration_items where source_company = v_company;
  insert into audit_log (actor_id, company_id, action, target_type, target_id, details)
  values (auth.uid(), v_company, 'comunidad_abandonada', 'platform_terms', null, null);
end $$;
revoke execute on function leave_platform_terms() from public, anon;
grant execute on function leave_platform_terms() to authenticated;

select json_build_object('funcion', exists (select 1 from pg_proc where proname = 'leave_platform_terms'));
