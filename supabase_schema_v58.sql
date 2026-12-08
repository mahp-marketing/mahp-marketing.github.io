-- ============================================================
-- MAHP — Esquema v58: categoría escrita cuando el giro es "Otro"
-- ============================================================
-- Pedido del PO (2026-12-08): al elegir "Otro" como giro del negocio se
-- puede escribir la categoría (p. ej. "Veterinaria"). La IA la usa en
-- hashtags, Contenido Predictivo e Inspiración. Para comparar con la red
-- MAHP el negocio sigue contando como giro "otro".
--   1. companies.industry_other (2–60 caracteres; solo con industry = 'otro').
--      hashtag_runs.industry_other: con qué categoría se calculó la corrida.
--   2. set_company_industry(p_company_id, p_industry, p_other default null):
--      reemplaza la versión de 2 parámetros (mismos permisos: company_admin
--      de la empresa o super_admin). Las llamadas con 2 parámetros siguen
--      funcionando por el valor por defecto.
-- Requiere v47.
-- ============================================================

alter table companies add column if not exists industry_other text
  check (industry_other is null or char_length(btrim(industry_other)) between 2 and 60);

-- La corrida de hashtags guarda la categoría con que se calculó: si cambia,
-- "Recalcular" no espera las 6 horas.
alter table hashtag_runs add column if not exists industry_other text;

drop function if exists set_company_industry(bigint, text);
create or replace function set_company_industry(p_company_id bigint, p_industry text, p_other text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (my_role() = 'super_admin' or (my_company_id() = p_company_id and my_role() = 'company_admin')) then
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
revoke execute on function set_company_industry(bigint, text, text) from public, anon;
grant execute on function set_company_industry(bigint, text, text) to authenticated;

select json_build_object(
  'columna', (select count(*) from information_schema.columns where table_name = 'companies' and column_name = 'industry_other'),
  'funcion', (select pg_get_function_identity_arguments(oid) from pg_proc where proname = 'set_company_industry')
);
