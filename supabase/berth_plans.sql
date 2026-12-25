-- ============================================================================
-- CaisLab — Tabela de Planejamentos Compartilhados no Supabase
-- Execute este script no SQL Editor do seu projeto Supabase:
-- Dashboard -> SQL Editor -> New query -> Cole e clique em Run
-- ============================================================================

create extension if not exists pgcrypto;

create table if not exists public.berth_plans (
  id uuid primary key default gen_random_uuid(),
  plan_name text not null default '',
  vessel_names text[] not null default '{}',
  vessel_count integer not null default 0,
  created_by text not null,
  planned_date timestamptz not null default now(),
  scenario jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists berth_plans_created_at_idx
  on public.berth_plans (created_at desc);

create index if not exists berth_plans_planned_date_idx
  on public.berth_plans (planned_date desc);

-- Habilita Row Level Security (RLS)
alter table public.berth_plans enable row level security;

-- Política pública de leitura, criação e exclusão para uso interno da equipe
-- (Caso futuramente adicione login via Supabase Auth, basta restringir aqui)
drop policy if exists "Permitir leitura publica de planejamentos" on public.berth_plans;
create policy "Permitir leitura publica de planejamentos"
  on public.berth_plans
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Permitir criacao publica de planejamentos" on public.berth_plans;
create policy "Permitir criacao publica de planejamentos"
  on public.berth_plans
  for insert
  to anon, authenticated
  with check (true);

drop policy if exists "Permitir exclusao publica de planejamentos" on public.berth_plans;
create policy "Permitir exclusao publica de planejamentos"
  on public.berth_plans
  for delete
  to anon, authenticated
  using (true);

-- ============================================================================
-- Retenção automática de 30 dias (evita acúmulo no banco de dados)
-- 1) Trigger automático: sempre que um planejamento novo é salvo,
--    exclui registros com mais de 30 dias.
-- ============================================================================
create or replace function public.cleanup_old_berth_plans()
returns trigger
language plpgsql
security definer
as $$
begin
  delete from public.berth_plans
  where created_at < now() - interval '30 days';
  return new;
end;
$$;

drop trigger if exists trg_cleanup_old_berth_plans on public.berth_plans;
create trigger trg_cleanup_old_berth_plans
  after insert on public.berth_plans
  for each statement
  execute function public.cleanup_old_berth_plans();

-- 2) (Opcional) Se quiser limpeza diária agendada mesmo sem novos envios,
--    habilite a extensão pg_cron em Database -> Extensions e execute:
-- select cron.schedule(
--   'cleanup-berth-plans-30-days',
--   '0 3 * * *',
--   $$delete from public.berth_plans where created_at < now() - interval '30 days';$$
-- );
