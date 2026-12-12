-- Sprint 7 completion: tighten legacy tenant policies and report workflows.

-- Admins can manage every legacy target; non-admin staff remain tenant-scoped.
drop policy if exists "targets read" on public.targets;
create policy "targets read" on public.targets
  for select to authenticated
  using (public.is_admin() or public.has_client_access(client_id));
drop policy if exists "targets insert" on public.targets;
create policy "targets insert" on public.targets
  for insert to authenticated
  with check (public.is_admin() or public.has_client_access(client_id));
drop policy if exists "targets update" on public.targets;
create policy "targets update" on public.targets
  for update to authenticated
  using (public.is_admin() or public.has_client_access(client_id))
  with check (public.is_admin() or public.has_client_access(client_id));

drop policy if exists "search_queries read" on public.search_queries;
create policy "search_queries read" on public.search_queries
  for select to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_target(target_id)));
drop policy if exists "search_queries insert" on public.search_queries;
create policy "search_queries insert" on public.search_queries
  for insert to authenticated
  with check (public.is_admin() or public.has_client_access(public.client_of_target(target_id)));
drop policy if exists "search_queries update" on public.search_queries;
create policy "search_queries update" on public.search_queries
  for update to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_target(target_id)))
  with check (public.is_admin() or public.has_client_access(public.client_of_target(target_id)));
drop policy if exists "search_queries delete" on public.search_queries;
create policy "search_queries delete" on public.search_queries
  for delete to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_target(target_id)));

drop policy if exists "scan_runs read" on public.scan_runs;
create policy "scan_runs read" on public.scan_runs
  for select to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_target(target_id)));
drop policy if exists "scan_runs insert" on public.scan_runs;
create policy "scan_runs insert" on public.scan_runs
  for insert to authenticated
  with check (public.is_admin() or public.has_client_access(public.client_of_target(target_id)));
drop policy if exists "scan_runs update" on public.scan_runs;
create policy "scan_runs update" on public.scan_runs
  for update to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_target(target_id)))
  with check (public.is_admin() or public.has_client_access(public.client_of_target(target_id)));

drop policy if exists "discovered_videos read" on public.discovered_videos;
create policy "discovered_videos read" on public.discovered_videos
  for select to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_target(target_id)));
drop policy if exists "discovered_videos insert" on public.discovered_videos;
create policy "discovered_videos insert" on public.discovered_videos
  for insert to authenticated
  with check (public.is_admin() or public.has_client_access(public.client_of_target(target_id)));
drop policy if exists "discovered_videos update" on public.discovered_videos;
create policy "discovered_videos update" on public.discovered_videos
  for update to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_target(target_id)))
  with check (public.is_admin() or public.has_client_access(public.client_of_target(target_id)));

drop policy if exists "analyses read" on public.analyses;
create policy "analyses read" on public.analyses
  for select to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_target(target_id)));
drop policy if exists "claims read" on public.claims;
create policy "claims read" on public.claims
  for select to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_target(target_id)));
drop policy if exists "monitoring_reports read" on public.monitoring_reports;
create policy "monitoring_reports read" on public.monitoring_reports
  for select to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_target(target_id)));
drop policy if exists "video_assets read" on public.video_assets;
create policy "video_assets read" on public.video_assets
  for select to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_video(video_id)));
drop policy if exists "transcripts read" on public.transcripts;
create policy "transcripts read" on public.transcripts
  for select to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_video(video_id)));
drop policy if exists "evidence read" on public.evidence;
create policy "evidence read" on public.evidence
  for select to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_video(video_id)));
drop policy if exists "review_actions read" on public.review_actions;
create policy "review_actions read" on public.review_actions
  for select to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_video(video_id)));
drop policy if exists "review_actions insert" on public.review_actions;
create policy "review_actions insert" on public.review_actions
  for insert to authenticated
  with check (
    reviewer_id = auth.uid()
    and (public.is_admin() or public.has_client_access(public.client_of_video(video_id)))
  );
drop policy if exists "removal_cases read" on public.removal_cases;
create policy "removal_cases read" on public.removal_cases
  for select to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_video(video_id)));
drop policy if exists "removal_cases insert" on public.removal_cases;
create policy "removal_cases insert" on public.removal_cases
  for insert to authenticated
  with check (public.is_admin() or public.has_client_access(public.client_of_video(video_id)));
drop policy if exists "removal_cases update" on public.removal_cases;
create policy "removal_cases update" on public.removal_cases
  for update to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_video(video_id)))
  with check (public.is_admin() or public.has_client_access(public.client_of_video(video_id)));

drop policy if exists "audit insert" on public.audit_events;
create policy "audit insert" on public.audit_events
  for insert to authenticated
  with check (actor_id = auth.uid());

-- Report creation is by the requesting staff member and starts as a draft.
drop policy if exists "period_report insert" on public.period_report;
create policy "period_report insert" on public.period_report
  for insert to authenticated
  with check (
    (public.is_admin() or public.has_client_access(client_id))
    and created_by = auth.uid()
    and status = 'draft'
    and approved_by is null
    and approved_at is null
  );

-- Only an admin may create or change schedules that generate pre-approved reports.
drop policy if exists "export_schedule insert" on public.export_schedule;
create policy "export_schedule insert" on public.export_schedule
  for insert to authenticated
  with check (public.is_admin() and created_by = auth.uid());
drop policy if exists "export_schedule update" on public.export_schedule;
create policy "export_schedule update" on public.export_schedule
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());
update public.export_schedule s
set enabled = false,
    next_run_at = null
where s.enabled
  and not exists (
    select 1
    from public.app_users u
    where u.id = s.created_by
      and u.role = 'admin'
  );

drop policy if exists "export_audit insert" on public.export_audit;
create policy "export_audit insert" on public.export_audit
  for insert to authenticated
  with check (
    actor_id = auth.uid()
    and (public.is_admin() or public.has_client_access(client_id))
  );

-- A report recipient is only verified through the OTP endpoint (service role);
-- direct authenticated writes must not be able to set verified_at themselves.
drop policy if exists "report_recipient insert" on public.report_recipient;
drop policy if exists "report_recipient update" on public.report_recipient;
revoke select on public.report_recipient from authenticated, anon;
revoke insert, update, delete on public.report_recipient from authenticated, anon;
grant select (id, client_id, method, address, display_name, verified_at, created_at, updated_at)
  on public.report_recipient to authenticated;

drop policy if exists "export_preset insert" on public.export_preset;
create policy "export_preset insert" on public.export_preset
  for insert to authenticated
  with check (
    (public.is_admin() or public.has_client_access(client_id))
    and created_by = auth.uid()
  );

drop policy if exists "report_delivery read" on public.report_delivery;
create policy "report_delivery read" on public.report_delivery
  for select to authenticated
  using (
    exists (
      select 1
      from public.period_report r
      join public.report_recipient recipient
        on recipient.id = report_delivery.recipient_id
       and recipient.client_id = r.client_id
      where r.id = report_delivery.report_id
        and (public.is_admin() or public.has_client_access(r.client_id))
    )
  );

-- Protect optional search/preset references from crossing tenant boundaries.
create unique index if not exists uq_search_id_client on public.search (id, client_id);
create unique index if not exists uq_export_preset_id_client on public.export_preset (id, client_id);
alter table public.period_report
  add constraint fk_period_report_search_client
  foreign key (search_id, client_id)
  references public.search (id, client_id)
  not valid;
alter table public.period_report
  add constraint fk_period_report_preset_client
  foreign key (preset_id, client_id)
  references public.export_preset (id, client_id)
  not valid;
alter table public.export_schedule
  add constraint fk_export_schedule_preset_client
  foreign key (preset_id, client_id)
  references public.export_preset (id, client_id)
  not valid;

-- One schedule can only create one report for a given reporting window.
alter table public.period_report
  add column if not exists schedule_id uuid references public.export_schedule (id) on delete set null;
create unique index if not exists uq_period_report_schedule_window
  on public.period_report (schedule_id, period_start, period_end)
  where schedule_id is not null;

-- Claim due schedules and create their report + queue job atomically. Multiple
-- workers serialize on SKIP LOCKED, and the unique report index prevents replay.
create or replace function public.enqueue_due_export_jobs(
  p_now timestamptz default now(),
  p_limit integer default 100
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  schedule_row public.export_schedule%rowtype;
  preset_row public.export_preset%rowtype;
  period_start timestamptz;
  period_end timestamptz;
  next_run timestamptz;
  report_id uuid;
  filters_json jsonb;
  selected_search_id uuid;
  enqueued_count integer := 0;
begin
  for schedule_row in
    select *
    from public.export_schedule
    where enabled
      and next_run_at is not null
      and next_run_at <= p_now
    order by next_run_at
    limit greatest(1, least(p_limit, 500))
    for update skip locked
  loop
    select * into preset_row
    from public.export_preset
    where id = schedule_row.preset_id
      and client_id = schedule_row.client_id;
    if not found then
      continue;
    end if;

    period_end := schedule_row.next_run_at;
    period_start := period_end - case
      when schedule_row.cadence = 'weekly' then interval '7 days'
      else interval '1 day'
    end;
    filters_json := coalesce(preset_row.filters, '{}'::jsonb);
    selected_search_id := null;
    if coalesce(filters_json ->> 'searchId', '') ~*
       '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select id into selected_search_id
      from public.search
      where id = (filters_json ->> 'searchId')::uuid
        and client_id = schedule_row.client_id;
    end if;

    insert into public.period_report (
      client_id, search_id, title, period_start, period_end, preset_id,
      schedule_id, status, filters, created_by, approved_by, approved_at
    )
    values (
      schedule_row.client_id,
      selected_search_id,
      schedule_row.name || ' - ' || period_start::date || ' to ' || period_end::date,
      period_start,
      period_end,
      preset_row.id,
      schedule_row.id,
      'approved',
      filters_json,
      schedule_row.created_by,
      schedule_row.created_by,
      p_now
    )
    on conflict (schedule_id, period_start, period_end)
      where schedule_id is not null
    do nothing
    returning id into report_id;

    if report_id is not null then
      insert into public.job_queue (client_id, queue, job_type, payload)
      values (
        schedule_row.client_id,
        'export',
        'export.report',
        jsonb_build_object('reportId', report_id, 'scheduled', true)
      );
      enqueued_count := enqueued_count + 1;
    end if;

    next_run := date_trunc('day', p_now)
      + make_interval(hours => schedule_row.hour_utc);
    if next_run <= p_now then
      next_run := next_run + interval '1 day';
    end if;
    if schedule_row.cadence = 'weekly' then
      next_run := date_trunc('day', p_now)
        + make_interval(hours => schedule_row.hour_utc)
        + make_interval(days => mod(
          coalesce(schedule_row.weekday, 1) - extract(dow from p_now)::integer + 7,
          7
        ));
      if next_run <= p_now then
        next_run := next_run + interval '7 days';
      end if;
    end if;

    update public.export_schedule
    set next_run_at = next_run,
        last_run_at = p_now
    where id = schedule_row.id;
  end loop;

  return enqueued_count;
end;
$$;

revoke execute on function public.enqueue_due_export_jobs(timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.enqueue_due_export_jobs(timestamptz, integer)
  to service_role;
