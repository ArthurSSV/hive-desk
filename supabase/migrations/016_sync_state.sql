-- 016: состояние синхронизации по всем счетам одним запросом (вместо ~5 запросов на счёт каждые 10 минут).
-- Меньше журналов Supabase (Log Ingestion) и трафика. Вызывать может только сервисный ключ.
-- Выполнить один раз в Supabase → SQL Editor.
create or replace function public.sync_state()
returns table(account_id bigint, last_ts timestamptz, missing bigint, last_day date, recent bigint[])
language sql stable security definer set search_path = public as $$
  select a.id,
    m.last_ts,
    (select count(*) from public.deals d where d.account_id = a.id
       and (d.lots is null or (d.is_close and d.conv is null) or (not d.is_close and d.net_profit <> 0))),
    (select max(s.day) from public.daily_stats s where s.account_id = a.id),
    (select array_agg(d.deal_id) from public.deals d where d.account_id = a.id and d.exec_ts >= m.last_ts - interval '2 hours')
  from public.ctrader_accounts a
  left join lateral (select max(d.exec_ts) as last_ts from public.deals d where d.account_id = a.id) m on true
  where a.active;
$$;
revoke all on function public.sync_state() from public, anon, authenticated;
