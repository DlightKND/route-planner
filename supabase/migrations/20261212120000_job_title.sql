-- Название заявки (макет v17: «Заявка №101 · Ремонт гидросистемы»).
-- Отдельное короткое поле: заметка остаётся описанием «Сути обращения».
-- Сохранение через dlight_private.request_finance_save: старые офлайн-черновики
-- без ключа title название не стирают.
begin;

alter table public.jobs add column if not exists title text not null default '';
alter table public.jobs drop constraint if exists jobs_title_length;
alter table public.jobs add constraint jobs_title_length check (char_length(title) <= 200);
comment on column public.jobs.title is 'Короткое название заявки, показывается под номером.';

create or replace function dlight_private.request_finance_save(p_id uuid, p_rec jsonb, p_works jsonb, p_parts jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  jid uuid := p_id;
  job public.jobs;
  manager boolean;
begin
  if auth.uid() is null then raise exception 'Требуется вход в приложение'; end if;
  if jsonb_typeof(p_rec) is distinct from 'object' then raise exception 'Некорректные данные заявки'; end if;
  manager := coalesce(public.user_role() in ('admin'), false);
  if jid is null and not manager then raise exception 'Только диспетчер создаёт заявку'; end if;

  if jid is null then
    insert into public.jobs(
      client_id, equipment_id, status, scheduled_date, time_window, due_date,
      assigned_engineer, engineer_ids, title, notes, at_depot, depot_id, created_by
    )
    values (
      (p_rec->>'client_id')::uuid,
      nullif(p_rec->>'equipment_id', '')::uuid,
      coalesce(nullif(p_rec->>'status', '')::public.job_status, 'open'::public.job_status),
      nullif(p_rec->>'scheduled_date', '')::date,
      coalesce(p_rec->>'time_window', ''),
      nullif(p_rec->>'due_date', '')::date,
      nullif(p_rec->>'assigned_engineer', '')::uuid,
      coalesce(array(select value::uuid from jsonb_array_elements_text(coalesce(p_rec->'engineer_ids', '[]'::jsonb))), '{}'::uuid[]),
      btrim(coalesce(p_rec->>'title', '')),
      coalesce(p_rec->>'notes', ''),
      coalesce((p_rec->>'at_depot')::boolean, false),
      nullif(p_rec->>'depot_id', '')::uuid,
      auth.uid()
    )
    returning id into jid;
  else
    select * into job from public.jobs where id = jid for update;
    if not found or job.deleted_at is not null then raise exception 'Заявка не найдена или недоступна'; end if;
    if not manager and (
      public.user_role() <> 'engineer'
      or not (auth.uid() = any(coalesce(job.engineer_ids, '{}'::uuid[])) or job.assigned_engineer = auth.uid())
    ) then
      raise exception 'Нет доступа к заявке';
    end if;
    if not manager and not (
      auth.uid() = any(coalesce(array(select value::uuid from jsonb_array_elements_text(coalesce(p_rec->'engineer_ids', '[]'::jsonb))), '{}'::uuid[]))
      or auth.uid() = nullif(p_rec->>'assigned_engineer', '')::uuid
    ) then
      raise exception 'Нельзя снять с себя доступ к заявке';
    end if;

    update public.jobs
       set client_id = (p_rec->>'client_id')::uuid,
           equipment_id = nullif(p_rec->>'equipment_id', '')::uuid,
           status = coalesce(nullif(p_rec->>'status', '')::public.job_status, status),
           scheduled_date = nullif(p_rec->>'scheduled_date', '')::date,
           time_window = coalesce(p_rec->>'time_window', ''),
           due_date = nullif(p_rec->>'due_date', '')::date,
           assigned_engineer = nullif(p_rec->>'assigned_engineer', '')::uuid,
           engineer_ids = coalesce(array(select value::uuid from jsonb_array_elements_text(coalesce(p_rec->'engineer_ids', '[]'::jsonb))), '{}'::uuid[]),
           title = case when p_rec ? 'title' then btrim(coalesce(p_rec->>'title', '')) else title end,
           notes = coalesce(p_rec->>'notes', ''),
           at_depot = coalesce((p_rec->>'at_depot')::boolean, false),
           depot_id = nullif(p_rec->>'depot_id', '')::uuid
     where id = jid;
  end if;

  return jsonb_build_object('job_id', jid, 'works', null, 'parts', null);
end
$function$;

commit;
