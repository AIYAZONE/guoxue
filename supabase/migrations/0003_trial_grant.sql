-- 免费档「渐进式摩擦」：一次性 Pro 体验额度发放标记
-- 在 Supabase 项目 SQL Editor 中执行本文件（或 0002_entitlements.sql 之后按序执行）。
--
-- 背景：免费用户每日 AI 额度用尽时，可一次性领取若干次 Pro 体验额度（写入 ai_credits），
--       降低首次付费心理门槛。trial_granted 用于服务端做幂等控制，确保每个账号只发放一次。
--
-- 说明：
-- - 新增列，不改动既有列与约束，向后兼容；未执行本迁移时接口会提示「请先升级数据库」。
-- - user_entitlements 行可能不存在（免费用户从未兑换），发放时会按需 upsert 创建。

alter table public.user_entitlements
  add column if not exists trial_granted boolean not null default false;
