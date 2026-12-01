-- Prueba de aislamiento — Tendencias externas (v49). ROLLBACK al final.
-- Como el admin de la empresa A: no ve ni toca las fuentes ni las
-- tendencias de B, y no puede escribir tendencias a mano.
begin;
create temp table resultados (prueba text, ok boolean, detalle text) on commit drop;
grant all on resultados to authenticated;
select set_config('t.a', a::text, true), set_config('t.b', b::text, true), set_config('t.admin_a', u::text, true)
from (
  select m1.company_id a, m2.company_id b, m1.user_id u
  from company_memberships m1
  join profiles p1 on p1.id = m1.user_id and p1.company_id = m1.company_id and p1.active and p1.role <> 'super_admin'
  join company_memberships m2 on m2.company_id <> m1.company_id and m2.active and m2.role = 'company_admin'
  where m1.active and m1.role = 'company_admin' limit 1
) x;
insert into trend_sources (company_id, kind, value, created_by) values (current_setting('t.b')::bigint, 'youtube_busqueda', 'prueba aislamiento', null);
insert into external_trends (company_id, platform, external_id, title, metrics)
values (current_setting('t.b')::bigint, 'youtube', 'test_tend_b', 'SECRETO B', '{"views": 1}');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', current_setting('t.admin_a'), 'role', 'authenticated')::text, true);
set local statement_timeout = '8s';
do $$
declare n int; b bigint := current_setting('t.b')::bigint; a bigint := current_setting('t.a')::bigint;
begin
  select count(*) into n from trend_sources where company_id = b;
  insert into resultados values ('no ve fuentes de otra empresa', n = 0, n::text);
  select count(*) into n from external_trends where company_id = b;
  insert into resultados values ('no ve tendencias de otra empresa', n = 0, n::text);
  begin
    insert into trend_sources (company_id, kind, value) values (b, 'youtube_busqueda', 'intrusa');
    insert into resultados values ('no agrega fuentes a otra empresa', false, 'permitido');
  exception when others then insert into resultados values ('no agrega fuentes a otra empresa', true, sqlerrm); end;
  with d as (delete from trend_sources where company_id = b returning 1) select count(*) into n from d;
  insert into resultados values ('no borra fuentes de otra empresa', n = 0, n::text);
  begin
    insert into external_trends (company_id, platform, external_id) values (a, 'youtube', 'falsa');
    insert into resultados values ('no escribe tendencias a mano', false, 'permitido');
  exception when others then insert into resultados values ('no escribe tendencias a mano', true, sqlerrm); end;
  insert into trend_sources (company_id, kind, value) values (a, 'youtube_busqueda', 'propia de prueba');
  select count(*) into n from trend_sources where company_id = a and value = 'propia de prueba';
  insert into resultados values ('control: el admin agrega fuentes a su empresa', n = 1, n::text);
end $$;
reset role;
select prueba, ok, detalle from resultados;
rollback;
