-- 015: дневник — два отдельных вопроса.
-- plan (уже есть) — «Торговал согласно дневному торговому плану?» да/нет
-- ts — «Торговал согласно ТС «Матрёшка»?» yes / no / partial; ts_note — что было вне ТС
-- Выполнить один раз в Supabase → SQL Editor.
alter table public.journal add column if not exists ts text check (ts in ('yes','no','partial'));
alter table public.journal add column if not exists ts_note text;
