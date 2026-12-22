-- Keys are per administrator. Only the server can call this RPC after Auth validation.
create schema if not exists stats_ai_private;
revoke all on schema stats_ai_private from public, anon, authenticated;
grant usage on schema stats_ai_private to service_role;
create table stats_ai_private.credentials (
 actor uuid primary key references auth.users(id) on delete cascade,
 secret_id uuid unique not null,
 last_call timestamptz
);
alter table stats_ai_private.credentials enable row level security;
revoke all on stats_ai_private.credentials from public,anon,authenticated;

create function stats_ai_private.clear_secret() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 delete from vault.secrets where id=old.secret_id;
 return old;
end $$;
revoke all on function stats_ai_private.clear_secret() from public,anon,authenticated;
create trigger stats_ai_clear after delete on stats_ai_private.credentials
 for each row execute function stats_ai_private.clear_secret();

create function stats_ai_private.access_key(p_actor uuid,p_action text,p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 sid uuid;
 api_key text;
begin
 if not exists (select 1 from public.profiles where id=p_actor and role='admin' and active is true)
 then return '{"code":"forbidden"}'; end if;
 select secret_id into sid from stats_ai_private.credentials where actor=p_actor for update;
 case p_action
 when 'status' then return jsonb_build_object('configured',sid is not null);
 when 'delete' then
   delete from stats_ai_private.credentials where actor=p_actor;
   return '{"configured":false}';
 when 'save' then
   if p_key is null or length(p_key)>503 or p_key !~ '^sk-[A-Za-z0-9_-]{20,}$' then return '{"code":"key"}'; end if;
   if sid is null then
     select vault.create_secret(p_key) into sid;
     insert into stats_ai_private.credentials(actor,secret_id) values (p_actor,sid);
   else
     perform vault.update_secret(sid,p_key);
   end if;
   return '{"configured":true}';
 when 'analyze' then
   if sid is null then return '{"code":"missing"}'; end if;
   update stats_ai_private.credentials set last_call=now() where actor=p_actor
    and (last_call is null or last_call<=now()-interval '20 seconds');
   if not found then return '{"code":"slow"}'; end if;
   select decrypted_secret into api_key from vault.decrypted_secrets where id=sid;
   if api_key is null then return '{"code":"missing"}'; end if;
   return jsonb_build_object('key',api_key);
 else return '{"code":"invalid"}';
 end case;
end $$;
revoke all on function stats_ai_private.access_key(uuid,text,text) from public,anon,authenticated;
grant execute on function stats_ai_private.access_key(uuid,text,text) to service_role;

create function public.stats_ai_access(p_actor uuid,p_action text,p_key text default null)
returns jsonb language sql security invoker set search_path='' as $$
 select stats_ai_private.access_key(p_actor,p_action,p_key);
$$;
revoke all on function public.stats_ai_access(uuid,text,text) from public,anon,authenticated;
grant execute on function public.stats_ai_access(uuid,text,text) to service_role;
