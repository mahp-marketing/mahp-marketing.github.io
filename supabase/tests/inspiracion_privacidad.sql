-- ============================================================
-- Prueba de privacidad — Inspiración / Lo Mejor de MAHP (v47)
-- ============================================================
-- Todo dentro de una transacción con ROLLBACK: no deja datos.
-- Publica términos de PRUEBA, hace que la empresa B los acepte, siembra
-- una pieza de B y corre el ranking; luego, como el admin de la empresa
-- A (rol authenticated, límite de 8 s), comprueba que:
--   * A ve la pieza de B en el ranking, pero sin empresa ni texto;
--   * A no puede leer la caché ni las aceptaciones de B;
--   * A no puede publicar términos ni aceptarlos por B;
--   * sin aceptar términos, una empresa no aparece en el ranking.
-- Uso: npx supabase db query --linked --yes -f supabase/tests/inspiracion_privacidad.sql
-- ============================================================
begin;
create temp table resultados (prueba text, ok boolean, detalle text) on commit drop;
grant all on resultados to authenticated;

select set_config('t.a', a::text, true), set_config('t.b', b::text, true), set_config('t.admin_a', u::text, true)
from (
  select m1.company_id a, m2.company_id b, m1.user_id u
  from company_memberships m1
  join profiles p1 on p1.id = m1.user_id and p1.company_id = m1.company_id and p1.active and p1.role <> 'super_admin'
  join company_memberships m2 on m2.company_id <> m1.company_id and m2.active and m2.role = 'company_admin'
  where m1.active and m1.role = 'company_admin'
  limit 1
) x;

-- Términos de PRUEBA (se deshacen con el rollback) aceptados solo por B.
insert into platform_terms (version, title, body) values ('prueba-rollback', 'PRUEBA', 'Texto de prueba de la transacción, se deshace.');
insert into company_terms_acceptance (company_id, terms_id) select current_setting('t.b')::bigint, id from platform_terms where version = 'prueba-rollback';
update companies set industry = 'restaurante' where id = current_setting('t.b')::bigint;
insert into meta_content_insights (company_id, channel, page_id, media_id, media_type, caption, published_at, metrics)
values (current_setting('t.b')::bigint, 'instagram', 'p', 'test_insp_b', 'REELS', 'TEXTO SECRETO DE B', now() - interval '2 days',
        '{"views": 5000, "reach": 3000, "likes": 200, "comments": 20, "shares": 30, "saved": 40}'),
       (current_setting('t.a')::bigint, 'instagram', 'p', 'test_insp_a', 'REELS', 'texto de A', now() - interval '2 days',
        '{"views": 9000, "reach": 6000, "likes": 400, "comments": 40, "shares": 60, "saved": 80}');
select refresh_mahp_inspiration();

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', current_setting('t.admin_a'), 'role', 'authenticated')::text, true);
set local statement_timeout = '8s';

do $$
declare
  n int; j json; t bigint;
begin
  select count(*) into n from get_mahp_inspiration(7, null, 30) g where g.thumbnail_url is null and g.media_type = 'REELS';
  select json_agg(row_to_json(g)) into j from get_mahp_inspiration(7, null, 30) g;
  insert into resultados values ('A ve la pieza de B en el ranking', coalesce(j::text, '') like '%restaurante%', coalesce(left(j::text, 120), 'vacío'));
  insert into resultados values ('el ranking no trae empresa, media_id ni texto',
    coalesce(j::text, '') not like '%TEXTO SECRETO%' and coalesce(j::text, '') not like '%test_insp_b%' and coalesce(j::text, '') not like '%source_company%', 'campos revisados');
  insert into resultados values ('sin aceptar términos, A no aparece', coalesce(j::text, '') not like '%"es_mia":true%', 'A no aceptó');

  begin
    select count(*) into n from inspiration_items;
    insert into resultados values ('no puede leer la caché directamente', false, n::text);
  exception when others then insert into resultados values ('no puede leer la caché directamente', true, sqlerrm); end;

  select count(*) into n from company_terms_acceptance where company_id = current_setting('t.b')::bigint;
  insert into resultados values ('no ve aceptaciones de otra empresa', n = 0, n::text);

  begin
    insert into platform_terms (version, title, body) values ('intruso', 'x', 'texto de veinte caracteres o más');
    insert into resultados values ('no puede publicar términos', false, 'permitido');
  exception when others then insert into resultados values ('no puede publicar términos', true, sqlerrm); end;

  select id into t from platform_terms where version = 'prueba-rollback';
  begin
    insert into company_terms_acceptance (company_id, terms_id) values (current_setting('t.b')::bigint, t);
    insert into resultados values ('no puede aceptar términos por otra empresa', false, 'permitido');
  exception when others then insert into resultados values ('no puede aceptar términos por otra empresa', true, sqlerrm); end;

  begin
    perform set_company_industry(current_setting('t.b')::bigint, 'salud');
    insert into resultados values ('no puede cambiar el giro de otra empresa', false, 'permitido');
  exception when others then insert into resultados values ('no puede cambiar el giro de otra empresa', true, sqlerrm); end;

  select count(*) into n from inspiration_adaptations where company_id = current_setting('t.b')::bigint;
  insert into resultados values ('no ve versiones adaptadas de otra empresa', n = 0, n::text);
end $$;

reset role;
select prueba, ok, detalle from resultados;
rollback;
