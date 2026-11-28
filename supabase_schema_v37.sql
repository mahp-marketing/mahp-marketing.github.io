-- ============================================================
-- MAHP — Esquema v37: borrar campañas
-- ============================================================
-- Qué cambia:
--   Antes, una campaña con actividades u objetivos (kpis) no se podía
--   borrar (FK sin acción). Decisión del PO, 2026-11-28:
--     - actividades.campaign_id → on delete set null: las actividades
--       se conservan y quedan "Sin campaña".
--     - kpis.campaign_id → on delete cascade: los objetivos de la
--       campaña se borran con ella (la sección "Objetivos" ya no se
--       muestra en la campaña).
--   follower_goals y points_log ya eran "set null" (v14/v15).
--   Quién borra no cambia: company_admin y super_admin
--   (campaigns_write, v2). Los directores solo editan (v36).
-- ============================================================

alter table actividades drop constraint if exists actividades_campaign_id_fkey;
alter table actividades add constraint actividades_campaign_id_fkey
  foreign key (campaign_id) references campaigns(id) on delete set null;

alter table kpis drop constraint if exists kpis_campaign_id_fkey;
alter table kpis add constraint kpis_campaign_id_fkey
  foreign key (campaign_id) references campaigns(id) on delete cascade;
