-- Keep scan candidate counts separate from actual scored matches.
create or replace function public.increment_scan_run_new_matches()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.scan_run_id is not null then
    update public.scan_runs
    set new_matches = new_matches + 1
    where id = new.scan_run_id;
  end if;
  return new;
end;
$$;

drop trigger if exists match_increments_scan_run_new_matches on public."match";
create trigger match_increments_scan_run_new_matches
after insert on public."match"
for each row execute function public.increment_scan_run_new_matches();

update public.scan_runs scan
set new_matches = (
  select count(*)
  from public."match" match
  where match.scan_run_id = scan.id
);
