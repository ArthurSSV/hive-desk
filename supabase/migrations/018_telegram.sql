-- 018: Telegram. Ник при регистрации + привязка бота для уведомлений.
-- Выполнить один раз в Supabase → SQL Editor.
alter table public.profiles add column if not exists telegram text;     -- @username, вводит сам человек
alter table public.profiles add column if not exists tg_chat_id bigint; -- чат с ботом после «Start»
alter table public.profiles add column if not exists tg_code text;      -- одноразовый код привязки
create unique index if not exists profiles_tg_code on public.profiles(tg_code) where tg_code is not null;

-- Служебное: что уже отправлено ботом (ключи вида journal:<id>:<день>) и курсор колокольчика.
create table if not exists public.tg_state (
  key text primary key,
  val text,
  at timestamptz not null default now()
);
alter table public.tg_state enable row level security; -- политик нет: доступ только у сервера

-- Ник из формы регистрации сохраняем в профиль
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  is_adm boolean := exists (select 1 from public.admin_emails a where lower(a.email) = lower(new.email));
  code text := (select invite_code from public.settings where id = 1);
  tg text := nullif(regexp_replace(trim(coalesce(new.raw_user_meta_data->>'telegram', '')), '^@*', ''), '');
begin
  if not is_adm and coalesce(trim(code), '') <> ''
     and lower(trim(coalesce(new.raw_user_meta_data->>'invite', ''))) <> lower(trim(code)) then
    raise exception 'INVALID_INVITE';
  end if;
  insert into public.profiles (id, name, email, role, telegram)
  values (new.id, coalesce(new.raw_user_meta_data->>'name', ''), coalesce(new.email, ''), case when is_adm then 'admin' else 'trader' end,
          case when tg is null then null else '@' || left(tg, 32) end)
  on conflict (id) do nothing;
  return new;
end $$;

-- Трейдер сам меняет имя и ник Telegram; привязку бота и всё остальное — только сервер и админ
create or replace function public.guard_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.id is distinct from old.id or new.role is distinct from old.role or new.email is distinct from old.email
       or new.team_id is distinct from old.team_id or new.wallet is distinct from old.wallet or new.created_at is distinct from old.created_at
       or new.is_trader is distinct from old.is_trader
       or new.left_at is distinct from old.left_at or new.left_access is distinct from old.left_access or new.left_note is distinct from old.left_note
       or new.tg_chat_id is distinct from old.tg_chat_id or new.tg_code is distinct from old.tg_code then
      raise exception 'Можно изменить только имя и Telegram';
    end if;
  end if;
  return new;
end $$;
