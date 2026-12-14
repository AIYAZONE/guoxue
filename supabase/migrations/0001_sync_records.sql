-- 账号与多端同步 · 记录级存储 + RLS
-- 在 Supabase 项目 SQL Editor 中执行本文件（见 README「账号与同步」）。
-- 记录级（user_id + kind + item_key）便于多端增量合并；deleted 为墓碑，用于传播删除。

create table if not exists public.sync_records (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,          -- note | reflect | sheng | progress | setting
  item_key text not null,
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  primary key (user_id, kind, item_key)
);

create index if not exists sync_records_user_updated_idx
  on public.sync_records (user_id, updated_at);

alter table public.sync_records enable row level security;

create policy "own rows - select" on public.sync_records for select using (auth.uid() = user_id);
create policy "own rows - insert" on public.sync_records for insert with check (auth.uid() = user_id);
create policy "own rows - update" on public.sync_records for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own rows - delete" on public.sync_records for delete using (auth.uid() = user_id);
