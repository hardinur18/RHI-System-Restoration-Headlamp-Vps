begin;
-- Only the local timer writes this singleton. The server returns the public summary to Owner.
create table if not exists public.rhi_backup_health (
  singleton boolean primary key default true check (singleton),
  checked_at timestamptz not null,
  problems text[] not null,
  last_offsite_at timestamptz,
  last_local_at timestamptz,
  disk_used_percent smallint not null check (disk_used_percent between 0 and 100)
);
alter table public.rhi_backup_health enable row level security;
revoke all on public.rhi_backup_health from public, anon, authenticated, service_role;
grant select on public.rhi_backup_health to service_role;
commit;
