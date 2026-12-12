-- Sprint 7 — Export and reporting (EX-1 … EX-5).
--
-- Adds saved export presets, reviewed period reports, scheduled deliveries,
-- export audit logs, and OTP-verified report recipients.

do $$
begin
  if not exists (select 1 from pg_type where typname = 'report_status') then
    create type public.report_status as enum (
      'draft',
      'pending_approval',
      'approved',
      'generating',
      'generated',
      'sent',
      'failed',
      'cancelled'
    );
  end if;
  if not exists (select 1 from pg_type where typname = 'export_format') then
    create type public.export_format as enum ('csv', 'xlsx');
  end if;
  if not exists (select 1 from pg_type where typname = 'recipient_verification_method') then
    create type public.recipient_verification_method as enum ('email', 'mobile');
  end if;
end $$;

create table if not exists public.export_preset (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null,
  format public.export_format not null default 'xlsx',
  columns text[] not null default array[]::text[],
  filters jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_export_preset_client_name unique (client_id, name)
);

create index if not exists idx_export_preset_client on public.export_preset (client_id, name);

create table if not exists public.period_report (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  search_id uuid references public.search (id) on delete set null,
  title text not null,
  period_start timestamptz not null,
  period_end timestamptz not null,
  preset_id uuid references public.export_preset (id) on delete set null,
  status public.report_status not null default 'draft',
  filters jsonb not null default '{}'::jsonb,
  row_count integer,
  storage_bucket text,
  storage_path text,
  sha256 text,
  created_by uuid references auth.users (id) on delete set null,
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  sent_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_report_period check (period_start <= period_end),
  constraint chk_report_sha256
    check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$')
);

create table if not exists public.export_schedule (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  preset_id uuid not null references public.export_preset (id) on delete cascade,
  name text not null,
  enabled boolean not null default true,
  cadence text not null check (cadence in ('daily', 'weekly')),
  weekday integer check (weekday between 0 and 6),
  hour_utc integer not null default 6 check (hour_utc between 0 and 23),
  next_run_at timestamptz,
  last_run_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_export_schedule_client_name unique (client_id, name)
);

create table if not exists public.report_recipient (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  method public.recipient_verification_method not null,
  address text not null,
  display_name text,
  verified_at timestamptz,
  verification_code_hash text,
  verification_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_report_recipient unique (client_id, method, address)
);

create table if not exists public.report_delivery (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.period_report (id) on delete cascade,
  recipient_id uuid not null references public.report_recipient (id) on delete cascade,
  status text not null default 'queued'
    check (status in ('queued', 'sent', 'failed')),
  provider text,
  provider_message_id text,
  error text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.export_audit (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.clients (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  report_id uuid references public.period_report (id) on delete set null,
  action text not null,
  format public.export_format,
  row_count integer,
  filter jsonb not null default '{}'::jsonb,
  storage_path text,
  sha256 text,
  created_at timestamptz not null default now()
);

create index if not exists idx_period_report_client_created
  on public.period_report (client_id, created_at desc);
create index if not exists idx_period_report_status
  on public.period_report (status);
create index if not exists idx_export_schedule_due
  on public.export_schedule (enabled, next_run_at);
create index if not exists idx_report_recipient_client
  on public.report_recipient (client_id, verified_at);
create index if not exists idx_export_audit_client_created
  on public.export_audit (client_id, created_at desc);

drop trigger if exists trg_export_preset_updated_at on public.export_preset;
create trigger trg_export_preset_updated_at
before update on public.export_preset
for each row execute function public.set_updated_at();

drop trigger if exists trg_period_report_updated_at on public.period_report;
create trigger trg_period_report_updated_at
before update on public.period_report
for each row execute function public.set_updated_at();

drop trigger if exists trg_export_schedule_updated_at on public.export_schedule;
create trigger trg_export_schedule_updated_at
before update on public.export_schedule
for each row execute function public.set_updated_at();

drop trigger if exists trg_report_recipient_updated_at on public.report_recipient;
create trigger trg_report_recipient_updated_at
before update on public.report_recipient
for each row execute function public.set_updated_at();

alter table public.export_preset enable row level security;
alter table public.period_report enable row level security;
alter table public.export_schedule enable row level security;
alter table public.report_recipient enable row level security;
alter table public.report_delivery enable row level security;
alter table public.export_audit enable row level security;

create policy "export_preset read" on public.export_preset
  for select to authenticated
  using (public.is_admin() or public.has_client_access(client_id));
create policy "export_preset insert" on public.export_preset
  for insert to authenticated
  with check (public.is_admin() or public.has_client_access(client_id));
create policy "export_preset update" on public.export_preset
  for update to authenticated
  using (public.is_admin() or public.has_client_access(client_id))
  with check (public.is_admin() or public.has_client_access(client_id));
create policy "export_preset delete" on public.export_preset
  for delete to authenticated
  using (public.is_admin() or public.has_client_access(client_id));

create policy "period_report read" on public.period_report
  for select to authenticated
  using (public.is_admin() or public.has_client_access(client_id));
create policy "period_report insert" on public.period_report
  for insert to authenticated
  with check (public.is_admin() or public.has_client_access(client_id));
create policy "period_report update" on public.period_report
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "export_schedule read" on public.export_schedule
  for select to authenticated
  using (public.is_admin() or public.has_client_access(client_id));
create policy "export_schedule insert" on public.export_schedule
  for insert to authenticated
  with check (public.is_admin() or public.has_client_access(client_id));
create policy "export_schedule update" on public.export_schedule
  for update to authenticated
  using (public.is_admin() or public.has_client_access(client_id))
  with check (public.is_admin() or public.has_client_access(client_id));

create policy "report_recipient read" on public.report_recipient
  for select to authenticated
  using (public.is_admin() or public.has_client_access(client_id));
create policy "report_recipient insert" on public.report_recipient
  for insert to authenticated
  with check (public.is_admin() or public.has_client_access(client_id));
create policy "report_recipient update" on public.report_recipient
  for update to authenticated
  using (public.is_admin() or public.has_client_access(client_id))
  with check (public.is_admin() or public.has_client_access(client_id));

create policy "report_delivery read" on public.report_delivery
  for select to authenticated
  using (
    exists (
      select 1 from public.period_report r
      where r.id = report_id
        and (public.is_admin() or public.has_client_access(r.client_id))
    )
  );

create policy "export_audit read" on public.export_audit
  for select to authenticated
  using (public.is_admin() or public.has_client_access(client_id));
create policy "export_audit insert" on public.export_audit
  for insert to authenticated
  with check (public.is_admin() or public.has_client_access(client_id));

revoke update, delete on public.export_audit from authenticated, anon;
