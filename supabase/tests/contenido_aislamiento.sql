-- ============================================================
-- Prueba de aislamiento multiempresa — Contenido maestro (v40/v41)
-- ============================================================
-- Criterio §12: "una empresa no puede acceder a la biblioteca privada
-- de otra". Corre TODO dentro de una transacción que termina en
-- ROLLBACK: no deja ningún dato. Toma dos empresas reales (A y B) con
-- un company_admin activo cada una, siembra datos de prueba en ambas y
-- se hace pasar por el admin de A (rol authenticated + su JWT).
-- Resultado: una fila por prueba con ok = true/false.
-- Uso: npx supabase db query --linked -f supabase/tests/contenido_aislamiento.sql
-- ============================================================
begin;

create temp table resultados (prueba text, ok boolean, detalle text) on commit drop;
grant all on resultados to authenticated;

-- Empresas y admin de A
select set_config('t.a', a::text, true), set_config('t.b', b::text, true), set_config('t.admin_a', u::text, true)
from (
  select m1.company_id a, m2.company_id b, m1.user_id u
  from company_memberships m1
  join profiles p1 on p1.id = m1.user_id and p1.company_id = m1.company_id and p1.active and p1.role <> 'super_admin'
  join company_memberships m2 on m2.company_id <> m1.company_id and m2.active and m2.role = 'company_admin'
  where m1.active and m1.role = 'company_admin'
  limit 1
) x;

-- Datos de prueba (como dueño de las tablas)
insert into content_library (company_id, channel, media_id, media_type, caption)
values (current_setting('t.a')::bigint, 'instagram', 'test_a_1', 'REELS', 'prueba A'),
       (current_setting('t.b')::bigint, 'instagram', 'test_b_1', 'REELS', 'prueba B (privada)');
insert into content_library_notes (library_id, company_id, author_id, body)
select id, company_id, null, 'nota privada' from content_library where media_id = 'test_b_1';
select set_config('t.lib_b', id::text, true) from content_library where media_id = 'test_b_1';
insert into content_metric_snapshots (company_id, channel, media_id, metrics)
values (current_setting('t.b')::bigint, 'instagram', 'test_b_1', '{"views": 1}');
insert into content_library_categories (company_id, name) values (current_setting('t.b')::bigint, 'zz prueba aislamiento');
insert into content_hub_settings (company_id, threshold) values (current_setting('t.b')::bigint, 77)
  on conflict (company_id) do update set threshold = 77;
insert into storage.objects (bucket_id, name) values ('contenido', current_setting('t.b') || '/test_aislamiento.jpg');

-- Ahora, como el admin de A
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', current_setting('t.admin_a'), 'role', 'authenticated')::text, true);

do $$
declare
  b bigint := current_setting('t.b')::bigint;
  a bigint := current_setting('t.a')::bigint;
  n int;
begin
  insert into resultados values ('se resolvió la empresa del usuario', my_company_id() = a, format('my_company_id=%s, A=%s, B=%s', my_company_id(), a, b));

  select count(*) into n from content_library where company_id = a and media_id = 'test_a_1';
  insert into resultados values ('control: ve su propia biblioteca', n = 1, n::text);

  select count(*) into n from content_library where company_id = b;
  insert into resultados values ('no ve la biblioteca de otra empresa', n = 0, n::text);
  select count(*) into n from content_library_notes where company_id = b;
  insert into resultados values ('no ve notas de otra empresa', n = 0, n::text);
  select count(*) into n from content_metric_snapshots where company_id = b;
  insert into resultados values ('no ve historial de otra empresa', n = 0, n::text);
  select count(*) into n from content_library_categories where company_id = b;
  insert into resultados values ('no ve categorías de otra empresa', n = 0, n::text);
  select count(*) into n from content_hub_settings where company_id = b;
  insert into resultados values ('no ve ajustes del índice de otra empresa', n = 0, n::text);
  select count(*) into n from storage.objects where bucket_id = 'contenido' and name like b || '/%';
  insert into resultados values ('no ve imágenes de otra empresa', n = 0, n::text);

  with u as (update content_library set status = 'archivado' where company_id = b returning 1) select count(*) into n from u;
  insert into resultados values ('no puede editar la biblioteca de otra empresa', n = 0, n::text);
  with d as (delete from content_library where company_id = b returning 1) select count(*) into n from d;
  insert into resultados values ('no puede borrar la biblioteca de otra empresa', n = 0, n::text);

  -- Con el id real del elemento de B (lo conoce aunque no pueda verlo).
  begin
    insert into content_library_notes (library_id, company_id, author_id, body)
    values (current_setting('t.lib_b')::bigint, b, auth.uid(), 'intrusa');
    insert into resultados values ('no puede anotar en la biblioteca de otra empresa', false, 'insert permitido');
  exception when others then
    insert into resultados values ('no puede anotar en la biblioteca de otra empresa', true, sqlerrm);
  end;
  begin
    insert into content_library_notes (library_id, company_id, author_id, body)
    values (current_setting('t.lib_b')::bigint, a, auth.uid(), 'intrusa disfrazada');
    insert into resultados values ('no puede anotar en B fingiendo ser de A', false, 'insert permitido');
  exception when others then
    insert into resultados values ('no puede anotar en B fingiendo ser de A', true, sqlerrm);
  end;

  begin
    insert into content_library (company_id, channel, media_id) values (a, 'instagram', 'directo');
    insert into resultados values ('no puede crear en la biblioteca sin la función', false, 'insert permitido');
  exception when others then
    insert into resultados values ('no puede crear en la biblioteca sin la función', true, sqlerrm);
  end;

  begin
    perform content_library_seed(b);
    insert into resultados values ('no puede sembrar categorías en otra empresa', false, 'permitido');
  exception when others then
    insert into resultados values ('no puede sembrar categorías en otra empresa', true, sqlerrm);
  end;

  begin
    update content_library set ai_analysis = '{"falso":true}' where company_id = a;
    insert into resultados values ('no puede escribir el análisis de IA a mano', false, 'update permitido');
  exception when others then
    insert into resultados values ('no puede escribir el análisis de IA a mano', true, sqlerrm);
  end;
end $$;

reset role;
select prueba, ok, detalle from resultados;
rollback;
