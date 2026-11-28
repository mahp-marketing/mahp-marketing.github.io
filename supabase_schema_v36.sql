-- ============================================================
-- MAHP — Esquema v36: directores editan campañas
-- ============================================================
-- Qué cambia (aditiva):
--   Los directores pueden EDITAR (update) las campañas de su empresa:
--   nombre, objetivo, fechas y estado. Crear y borrar siguen siendo
--   solo de company_admin y super_admin (política campaigns_write de
--   v2, sin tocar). Las políticas permisivas se suman con OR.
-- Pedido del PO, 2026-11-28.
-- ============================================================

drop policy if exists "campaigns_update_director" on campaigns;

create policy "campaigns_update_director" on campaigns
  for update to authenticated
  using (my_role() = 'director' and company_id = my_company_id())
  with check (my_role() = 'director' and company_id = my_company_id());
