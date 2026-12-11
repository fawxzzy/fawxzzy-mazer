-- Read-only addition to the fresh preimage before apply (one statement, passes the sb-query.ps1 screen):
-- default ACLs that would attach to new objects in schema mazer (or globally), and the memberships of the client roles
-- and the runner. Expected: no default ACL giving anon/authenticated table or function rights in mazer; the runner
-- facts unchanged from preimage/pack (query 90). Any surprise: stop and re-review before the apply.
select 'default_acl' as kind,
       coalesce(r.rolname, '?') || ' schema=' || coalesce(n.nspname, '(all)') || ' type=' || d.defaclobjtype::text
         || ' acl=' || d.defaclacl::text as detail
from pg_catalog.pg_default_acl d
left join pg_catalog.pg_roles r on r.oid = d.defaclrole
left join pg_catalog.pg_namespace n on n.oid = d.defaclnamespace
where d.defaclnamespace = 0 or n.nspname = 'mazer'
union all
select 'membership', m.rolname || ' in ' || g.rolname
from pg_catalog.pg_auth_members a
join pg_catalog.pg_roles m on m.oid = a.member
join pg_catalog.pg_roles g on g.oid = a.roleid
where m.rolname in ('postgres', 'anon', 'authenticated', 'service_role')
   or g.rolname in ('anon', 'authenticated', 'service_role')
order by 1, 2;
