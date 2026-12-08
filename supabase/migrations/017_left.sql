-- 017: «Вышел из челленджа». Дата выхода — последний день, который ещё считается в «Сводке».
-- Доступ после выхода: view — только просмотр своей истории, block — вход закрыт.
-- Выполнить один раз в Supabase → SQL Editor.
alter table public.profiles add column if not exists left_at date;
alter table public.profiles add column if not exists left_access text check (left_access in ('view', 'block'));
alter table public.profiles add column if not exists left_note text;

-- Трейдер не может сам снять или поменять отметку о выходе
create or replace function public.guard_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.id is distinct from old.id or new.role is distinct from old.role or new.email is distinct from old.email
       or new.team_id is distinct from old.team_id or new.wallet is distinct from old.wallet or new.created_at is distinct from old.created_at
       or new.is_trader is distinct from old.is_trader
       or new.left_at is distinct from old.left_at or new.left_access is distinct from old.left_access or new.left_note is distinct from old.left_note then
      raise exception 'Можно изменить только имя';
    end if;
  end if;
  return new;
end $$;

-- Вышедший участник ничего не пишет сам: ни дневник, ни счета (система и админ — могут)
create or replace function public.guard_left() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin()
     and exists (select 1 from public.profiles p where p.id = auth.uid() and p.left_at is not null) then
    raise exception 'Участие в челлендже завершено';
  end if;
  return new;
end $$;
drop trigger if exists guard_left on public.journal;
create trigger guard_left before insert or update on public.journal for each row execute function public.guard_left();
drop trigger if exists guard_left on public.ctrader_accounts;
create trigger guard_left before insert or update on public.ctrader_accounts for each row execute function public.guard_left();
