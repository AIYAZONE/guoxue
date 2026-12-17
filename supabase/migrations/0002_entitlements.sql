-- 用户权益、兑换码与 AI 伴读每日额度（商业化 Stage 1 底座）
-- 在 Supabase 项目 SQL Editor 中执行本文件。
-- - user_entitlements：用户当前方案（free / pro / lifetime）、永久 AI 点数包与到期时间。
--   RLS 仅允许本人读取；写入一律走服务端 service_role（/api/redeem）。
-- - redemption_codes：兑换码表，RLS 开启且无公开策略，仅服务端 service_role 可读写。
-- - ai_usage_daily：按日统计 AI 伴读使用次数，仅服务端 service_role 可读写。

create table if not exists public.user_entitlements (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free', 'pro', 'lifetime')),
  ai_credits integer not null default 0 check (ai_credits >= 0),
  expires_at timestamptz null,
  source text not null default 'redeem',
  updated_at timestamptz not null default now()
);

alter table public.user_entitlements enable row level security;

drop policy if exists "own entitlement - select" on public.user_entitlements;
create policy "own entitlement - select"
  on public.user_entitlements for select
  using (auth.uid() = user_id);

create table if not exists public.redemption_codes (
  code text primary key,
  plan text not null default 'pro' check (plan in ('pro', 'lifetime', 'credits')),
  duration_days integer not null default 365 check (duration_days >= 0),
  ai_credits integer not null default 0 check (ai_credits >= 0),
  max_uses integer not null default 1 check (max_uses >= 1),
  used_count integer not null default 0 check (used_count >= 0),
  note text not null default '',
  expires_at timestamptz null,
  created_at timestamptz not null default now()
);

alter table public.redemption_codes enable row level security;

create table if not exists public.ai_usage_daily (
  user_key text not null,
  usage_date date not null default current_date,
  used_count integer not null default 0 check (used_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_key, usage_date)
);

alter table public.ai_usage_daily enable row level security;
