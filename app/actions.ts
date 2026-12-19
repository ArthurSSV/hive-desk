"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { requireAdmin, requireUser, serviceClient, userClient, hasLeft } from "@/lib/supabase";
import { createClient } from "@supabase/supabase-js";
import { supabaseUrl, anonKey, appUrl } from "@/lib/env";
import { dayKey, journalDays } from "@/lib/engine";
import { loadRules, recompute } from "@/lib/sync";
import { normalizeRules, GUIDE_BUCKET } from "@/lib/rules";
import { dispatchSync, requestSync } from "@/lib/dispatch";
import { normTg, tgApi, tgReady, tgSecret, tgSendTo } from "@/lib/telegram";
import { randomBytes } from "crypto";

export async function signOut() {
  await userClient().auth.signOut();
  redirect("/login");
}

export async function saveJournal(fd: FormData) {
  const { sb, profile } = await requireUser();
  if (hasLeft(profile)) redirect("/dashboard"); // вышел из челленджа — только просмотр
  const rules = await loadRules(sb);
  const today = dayKey(new Date(), rules.tz);
  const open = journalDays(today);
  const day = String(fd.get("day") || open[open.length - 1]);
  // Заполнять и править можно сегодня и три предыдущих торговых дня (выходные не считаются)
  if (!open.includes(day)) redirect("/dashboard?je=window#journal");
  const mood = Number(fd.get("mood")) || null;
  const plan = fd.get("plan") === "1" ? true : fd.get("plan") === "0" ? false : null;
  const tsRaw = String(fd.get("ts") || ""), ts = ["yes", "no", "partial"].includes(tsRaw) ? tsRaw : null;
  const ts_note = ts && ts !== "yes" ? String(fd.get("ts_note") || "").trim().slice(0, 500) || null : null;
  const note = String(fd.get("note") || "").slice(0, 2000);
  // Обязательны: состояние, план дня и ТС
  if (!mood || plan == null || !ts) redirect(`/dashboard?jd=${day}&je=required#journal`);
  const row = { user_id: profile.id, day, mood, plan, note, updated_at: new Date().toISOString() };
  const { error } = await sb.from("journal").upsert({ ...row, ts, ts_note });
  // До миграции 015 колонок ts нет — сохраняем остальное, чтобы дневник не терялся
  if (error) await sb.from("journal").upsert(row);
  // Флаги «нет отчёта» и «не по плану» зависят от дневника — пересчитываем сразу, не дожидаясь синхронизации
  try {
    if (!(await dispatchSync({ userId: profile.id, full: true }))) {
      const svc = serviceClient();
      const { data: accs } = await svc.from("ctrader_accounts").select("*").eq("user_id", profile.id).eq("active", true).eq("removed", false);
      for (const a of accs || []) if (a.initial_balance != null) await recompute(svc, a, rules, Number(a.initial_balance));
    }
  } catch { /* пересчитает ближайшая синхронизация */ }
  revalidatePath("/dashboard"); revalidatePath(`/admin/trader/${profile.id}`); revalidatePath("/admin");
  redirect(`/dashboard?jd=${day}&js=1#journal`);
}

export async function activateAccount(fd: FormData) {
  const { sb, profile } = await requireUser();
  if (hasLeft(profile)) redirect("/dashboard"); // вышел из челленджа — только просмотр
  const id = Number(fd.get("id"));
  const phase = Number(fd.get("phase"));
  const initial = fd.get("initial") ? Number(fd.get("initial")) : null;
  const { data: acc } = await sb.from("ctrader_accounts").select("*").eq("id", id).eq("user_id", profile.id).single();
  if (!acc || acc.removed || acc.archived) redirect("/connect");
  // У подтверждённого счёта поля этапа и баланса заблокированы и в форме не приходят
  if (!acc.balance_locked && (![1, 2, 3].includes(phase) || (initial != null && !(initial >= 100 && initial <= 10_000_000)))) redirect("/connect?error=" + encodeURIComponent("Проверьте этап и начальный баланс"));
  // Одновременно отслеживается один счёт — остальные выключаем (только реально включённые и не удалённые)
  await serviceClient().from("ctrader_accounts").update({ active: false }).eq("user_id", profile.id).eq("active", true).neq("id", id);
  // Подтверждённые админом этап и баланс трейдер не меняет (это же проверяет база)
  const { error } = await sb.from("ctrader_accounts").update(acc.balance_locked ? { active: true } : { active: true, phase, initial_balance: initial }).eq("id", id).eq("user_id", profile.id);
  if (error) redirect("/connect?error=" + encodeURIComponent(error.message));
  await requestSync(serviceClient(), profile.id);
  redirect("/dashboard");
}

/** Кнопка «Обновить»: синхронизация уходит в GitHub Actions, данные появятся примерно через минуту. */
export async function syncMe(): Promise<"queued" | "done" | "wait"> {
  const { sb, profile } = await requireUser();
  if (hasLeft(profile)) return "wait";
  // Не чаще раза в минуту, чтобы не упираться в лимиты cTrader
  const { data: accs } = await sb.from("ctrader_accounts").select("last_synced_at").eq("user_id", profile.id).eq("active", true);
  const last = Math.max(0, ...(accs || []).map(a => (a.last_synced_at ? Date.parse(a.last_synced_at) : 0)));
  if (Date.now() - last < 60_000) { revalidatePath("/dashboard"); return "wait"; }
  const r = await requestSync(serviceClient(), profile.id);
  revalidatePath("/dashboard");
  return r;
}

export async function syncUser(fd: FormData): Promise<"queued" | "done" | "wait"> {
  await requireAdmin();
  const id = String(fd.get("user"));
  const r = await requestSync(serviceClient(), id);
  revalidatePath("/admin"); revalidatePath(`/admin/trader/${id}`);
  return r;
}

export async function saveRules(fd: FormData) {
  const { sb } = await requireAdmin();
  const cur = await loadRules(sb);
  const next: any = { ...cur };
  for (const k of ["p1", "p2", "daily", "max", "minDays", "profitDayPct", "redDaily", "redDD"]) { const v = Number(fd.get(k)); if (v > 0) next[k] = v; }
  for (const k of ["zoneGreen1", "zoneGreen2", "zoneGreenF"]) { const v = fd.get(k); if (v !== null && v !== "" && Number.isFinite(Number(v))) next[k] = Number(v); }
  // Пороги убытка храним отрицательными, даже если ввели «2» вместо «−2»
  for (const k of ["zoneYellow", "zoneRed"]) { const v = fd.get(k); if (v !== null && v !== "" && Number.isFinite(Number(v))) next[k] = -Math.abs(Number(v)); }
  if (next.zoneRed > next.zoneYellow) [next.zoneRed, next.zoneYellow] = [next.zoneYellow, next.zoneRed];
  revalidatePath("/admin"); revalidatePath("/dashboard");
  const tz = String(fd.get("tz") || "").trim(); if (tz) { try { new Intl.DateTimeFormat("en", { timeZone: tz }); next.tz = tz; } catch {} }
  // Новогоднее оформление
  if (fd.has("nyForm")) {
    const ny: any = { ...(cur.ny || {}) };
    for (const k of ["on", "snow", "garland", "hat", "banner", "glow", "music"]) ny[k] = fd.get("ny_" + k) === "on";
    for (const k of ["from", "to"]) { const v = String(fd.get("ny_" + k) || ""); if (/^\d{4}-\d{2}-\d{2}$/.test(v)) ny[k] = v; }
    next.ny = ny;
  }
  // Telegram-бот: что присылать и в какой час (по часовому поясу торгового дня)
  if (fd.has("tgForm")) {
    const tg: any = { ...(cur.tg || {}) };
    for (const k of ["journal", "summary", "events", "bell"]) tg[k] = fd.get("tg_" + k) === "on";
    for (const k of ["journalHour", "summaryHour"]) { const v = Math.round(Number(fd.get("tg_" + k))); if (v >= 0 && v <= 23) tg[k] = v; }
    next.tg = tg;
  }
  if (fd.has("groupStart")) { const gs = String(fd.get("groupStart") || "").trim(); next.groupStart = /^\d{4}-\d{2}-\d{2}$/.test(gs) ? gs : null; }
  await sb.from("settings").update({ rules: normalizeRules(next) }).eq("id", 1);
  revalidatePath("/admin/rules");
  redirect("/admin/rules?saved=1");
}

export async function removeTrader(fd: FormData) {
  await requireAdmin();
  const id = String(fd.get("user"));
  await serviceClient().auth.admin.deleteUser(id); // профиль и данные удаляются каскадом
  revalidatePath("/admin");
  redirect("/admin");
}

// ---------- Команды кураторов ----------
export async function createTeam(fd: FormData) {
  const { sb } = await requireAdmin();
  const name = String(fd.get("name") || "").trim().slice(0, 60);
  if (!name) redirect("/admin/teams?e=name");
  await sb.from("teams").insert({ name, curator: String(fd.get("curator") || "").trim().slice(0, 60) || null });
  revalidatePath("/admin/teams"); redirect("/admin/teams?ok=created");
}

export async function updateTeam(fd: FormData) {
  const { sb } = await requireAdmin();
  const id = Number(fd.get("id")), name = String(fd.get("name") || "").trim().slice(0, 60);
  if (!id || !name) redirect("/admin/teams?e=name");
  await sb.from("teams").update({ name, curator: String(fd.get("curator") || "").trim().slice(0, 60) || null }).eq("id", id);
  revalidatePath("/admin/teams"); redirect("/admin/teams?ok=saved");
}

export async function deleteTeam(fd: FormData) {
  const { sb } = await requireAdmin();
  await sb.from("teams").delete().eq("id", Number(fd.get("id"))); // участники становятся «без команды»
  revalidatePath("/admin/teams"); redirect("/admin/teams?ok=deleted");
}

export async function assignTeams(fd: FormData) {
  const { sb } = await requireAdmin();
  const groups = new Map<string, string[]>();
  for (const [k, v] of fd.entries()) if (k.startsWith("t_")) { const t = String(v); if (!groups.has(t)) groups.set(t, []); groups.get(t)!.push(k.slice(2)); }
  for (const [t, users] of groups) await sb.from("profiles").update({ team_id: t ? Number(t) : null }).in("id", users);
  revalidatePath("/admin/teams"); revalidatePath("/admin"); revalidatePath("/admin/summary");
  redirect("/admin/teams?ok=assigned");
}

// ---------- Админ: подтверждение счёта и код приглашения ----------
export async function confirmAccount(fd: FormData) {
  const { sb } = await requireAdmin();
  const id = Number(fd.get("id")), user = String(fd.get("user")), phase = Number(fd.get("phase")), initial = Number(fd.get("initial"));
  if (![1, 2, 3].includes(phase) || !(initial >= 100)) redirect(`/admin/trader/${user}?e=account`);
  await sb.from("ctrader_accounts").update({ phase, initial_balance: initial, balance_locked: fd.get("lock") !== "0" }).eq("id", id);
  await requestSync(serviceClient(), user);
  revalidatePath(`/admin/trader/${user}`); revalidatePath("/admin");
  redirect(`/admin/trader/${user}?ok=account`);
}

export async function saveInvite(fd: FormData) {
  const { sb } = await requireAdmin();
  let code = String(fd.get("invite") || "").trim();
  if (fd.get("gen")) code = Array.from(crypto.getRandomValues(new Uint8Array(5)), b => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join("");
  await sb.from("settings").update({ invite_code: code.slice(0, 40) || null }).eq("id", 1);
  revalidatePath("/admin/rules"); revalidatePath("/admin");
  redirect("/admin/rules?saved=invite");
}

// ---------- Удаление счёта: трейдер просит, админ подтверждает ----------
export async function requestRemoval(fd: FormData) {
  const { sb, profile } = await requireUser();
  if (hasLeft(profile)) redirect("/dashboard"); // вышел из челленджа — только просмотр
  const cancel = fd.get("cancel") === "1";
  await sb.from("ctrader_accounts").update({ delete_requested_at: cancel ? null : new Date().toISOString() }).eq("id", Number(fd.get("id"))).eq("user_id", profile.id);
  revalidatePath("/connect");
  redirect(`/connect?ok=${cancel ? "cancel" : "requested"}`);
}

export async function adminAccountAction(fd: FormData) {
  await requireAdmin();
  const sb = serviceClient();
  const id = Number(fd.get("id")), user = String(fd.get("user")), act = String(fd.get("act"));
  if (act === "remove") {
    // Счёт удаляется целиком вместе с историей; при новом подключении cTrader он появится снова как новый
    await sb.from("ctrader_accounts").delete().eq("id", id);
  } else if (act === "archive" || act === "unarchive") {
    // Архив: счёт перестаёт синхронизироваться и уходит из «Группы», история остаётся (колонка — миграция 014)
    const on = act === "archive";
    const { error } = await sb.from("ctrader_accounts").update(on ? { archived: true, archived_at: new Date().toISOString(), active: false } : { archived: false, archived_at: null, active: true }).eq("id", id);
    if (error) redirect(`/admin/trader/${user}?e=migrate14`);
    revalidatePath("/admin/summary");
  } else if (act === "reject") {
    await sb.from("ctrader_accounts").update({ delete_requested_at: null }).eq("id", id);
  } else if (act === "fail" || act === "unfail") {
    // Ручная отметка Failed: колонка появляется после миграции 011
    const { error } = await sb.from("ctrader_accounts").update({ manual_failed: act === "fail" }).eq("id", id);
    if (error) redirect(`/admin/trader/${user}?e=migrate`);
    try {
      const rules = await loadRules(sb);
      const { data: a } = await sb.from("ctrader_accounts").select("*").eq("id", id).single();
      if (a?.initial_balance != null) await recompute(sb, a, rules, Number(a.initial_balance));
    } catch { /* пересчитает ближайшая синхронизация */ }
  }
  revalidatePath(`/admin/trader/${user}`); revalidatePath("/admin");
  redirect(`/admin/trader/${user}?ok=${act}`);
}

// ---------- Админ, который тоже торгует ----------
export async function setSelfTrader(fd: FormData) {
  const { sb, profile } = await requireAdmin();
  const on = fd.get("on") === "1";
  await sb.from("profiles").update({ is_trader: on }).eq("id", profile.id);
  revalidatePath("/", "layout");
  redirect(on ? "/connect" : "/admin/rules?saved=self");
}

// ---------- Админ: ссылка для сброса пароля ----------
export async function sendPasswordReset(fd: FormData) {
  await requireAdmin();
  const user = String(fd.get("user"));
  const { data: p } = await serviceClient().from("profiles").select("email").eq("id", user).single();
  if (!p?.email) redirect(`/admin/trader/${user}?e=reset`);
  // Отдельный клиент без cookies, чтобы не трогать сессию админа
  const anon = createClient(supabaseUrl(), anonKey(), { auth: { persistSession: false, autoRefreshToken: false } });
  const site = appUrl() || "https://hive-desk-nu.vercel.app";
  const { error } = await anon.auth.resetPasswordForEmail(p!.email, { redirectTo: `${site}/auth/confirm?next=/reset` });
  redirect(`/admin/trader/${user}?${error ? "e=reset" : "ok=reset"}`);
}

// ---------- Материал для трейдеров (кнопка в шапке) ----------
async function guideOf(sb: any) {
  const { data } = await sb.from("settings").select("rules").eq("id", 1).single();
  return { raw: (data?.rules || {}) as any, guide: normalizeRules(data?.rules).guide! };
}

/** Ссылка для загрузки PDF напрямую в закрытое хранилище (мимо лимита размера запроса Vercel). */
export async function guideUploadUrl(name: string, size: number): Promise<{ path: string; token: string } | { error: string }> {
  await requireAdmin();
  if (!/\.pdf$/i.test(name)) return { error: "Нужен файл PDF" };
  if (!(size > 0 && size <= 50 * 1024 * 1024)) return { error: "Файл больше 50 МБ" };
  const svc = serviceClient();
  const { error: be } = await svc.storage.createBucket(GUIDE_BUCKET, { public: false });
  if (be && !/exist/i.test(be.message)) return { error: "Хранилище: " + be.message };
  const path = `guide/${Date.now()}.pdf`;
  const { data, error } = await svc.storage.from(GUIDE_BUCKET).createSignedUploadUrl(path);
  if (error || !data) return { error: error?.message || "Не удалось подготовить загрузку" };
  return { path, token: data.token };
}

/** После загрузки: запоминаем новый файл и удаляем прежний. */
export async function guideSaveFile(path: string, name: string, size: number) {
  await requireAdmin();
  if (!/^guide\/\d+\.pdf$/.test(path)) return { error: "Неверный путь" };
  const svc = serviceClient();
  const { raw, guide } = await guideOf(svc);
  const old = guide.file;
  const next = { ...guide, file: path, name: name.slice(0, 200), size, at: new Date().toISOString() };
  await svc.from("settings").update({ rules: { ...raw, guide: next } }).eq("id", 1);
  if (old && old !== path) await svc.storage.from(GUIDE_BUCKET).remove([old]);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function guideSaveText(fd: FormData) {
  await requireAdmin();
  const svc = serviceClient();
  const { raw, guide } = await guideOf(svc);
  const title = String(fd.get("title") || "").trim().slice(0, 60) || guide.title;
  const note = String(fd.get("note") || "").trim().slice(0, 60);
  await svc.from("settings").update({ rules: { ...raw, guide: { ...guide, title, note, show: fd.get("show") === "1" } } }).eq("id", 1);
  revalidatePath("/", "layout");
  redirect("/admin/rules?saved=guide#guide");
}

// ---------- Вышел из челленджа (миграция 017) ----------
export async function setLeft(fd: FormData) {
  await requireAdmin();
  const user = String(fd.get("user"));
  const day = String(fd.get("left_at") || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) redirect(`/admin/trader/${user}?e=left`);
  const access = fd.get("left_access") === "block" ? "block" : "view";
  const note = String(fd.get("left_note") || "").trim().slice(0, 200) || null;
  const { error } = await serviceClient().from("profiles").update({ left_at: day, left_access: access, left_note: note }).eq("id", user).neq("role", "admin");
  if (error) redirect(`/admin/trader/${user}?e=migrate17`);
  revalidatePath("/admin"); revalidatePath("/admin/summary"); revalidatePath(`/admin/trader/${user}`);
  redirect(`/admin/trader/${user}?ok=left`);
}

export async function clearLeft(fd: FormData) {
  await requireAdmin();
  const user = String(fd.get("user"));
  const { error } = await serviceClient().from("profiles").update({ left_at: null, left_access: null, left_note: null }).eq("id", user);
  if (error) redirect(`/admin/trader/${user}?e=migrate17`);
  // Синхронизация возобновится со следующего запуска; сразу подтягиваем пропущенные дни
  try { await requestSync(serviceClient(), user); } catch { /* догонит крон */ }
  revalidatePath("/admin"); revalidatePath("/admin/summary"); revalidatePath(`/admin/trader/${user}`);
  redirect(`/admin/trader/${user}?ok=back`);
}

// ---------- Telegram (миграция 018) ----------
/** Ник Telegram: трейдер сам (из кабинета) или админ (на странице трейдера). */
export async function saveTelegram(fd: FormData) {
  const { sb, profile } = await requireUser();
  const user = String(fd.get("user") || profile.id), back = String(fd.get("back") || "/dashboard");
  const tg = normTg(fd.get("telegram"));
  const to = (q: string) => redirect(back + (back.includes("?") ? "&" : "?") + q);
  if (!tg) to("tg=bad");
  if (user !== profile.id && profile.role !== "admin") redirect("/dashboard");
  const { error } = user === profile.id ? await sb.from("profiles").update({ telegram: tg }).eq("id", user) : await serviceClient().from("profiles").update({ telegram: tg }).eq("id", user);
  if (error) to("tg=migrate");
  revalidatePath(back.split("?")[0]);
  to("tg=saved");
}

/** «Подключить Telegram»: одноразовый код и переход в бота. */
export async function tgLink() {
  const { profile } = await requireUser();
  const svc = serviceClient();
  const R = await loadRules(svc);
  if (!tgReady() || !R.tg?.bot) redirect(`${profile.role === "admin" ? "/admin/rules" : "/dashboard"}?tg=nobot`);
  const code = randomBytes(12).toString("hex");
  const { error } = await svc.from("profiles").update({ tg_code: code }).eq("id", profile.id);
  if (error) redirect(`${profile.role === "admin" ? "/admin/rules" : "/dashboard"}?tg=migrate`);
  redirect(`https://t.me/${R.tg!.bot}?start=${code}`);
}

export async function tgUnlink(fd: FormData) {
  const { profile } = await requireUser();
  const back = String(fd.get("back") || "/dashboard");
  await serviceClient().from("profiles").update({ tg_chat_id: null, tg_code: null }).eq("id", profile.id);
  revalidatePath(back);
  redirect(back + "?tg=off");
}

/** Админ: проверить токен, запомнить имя бота и поставить вебхук на текущий сайт. */
export async function tgSetup() {
  const { sb } = await requireAdmin();
  if (!tgReady()) redirect("/admin/rules?tg=notoken");
  const me = await tgApi("getMe", {});
  if (!me?.ok) redirect("/admin/rules?tg=badtoken");
  const h = headers(), origin = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || `${h.get("x-forwarded-proto") || "https"}://${h.get("x-forwarded-host") || h.get("host")}`;
  const wh = await tgApi("setWebhook", { url: `${origin}/api/telegram`, secret_token: tgSecret(), allowed_updates: ["message"], drop_pending_updates: true });
  if (!wh?.ok) redirect("/admin/rules?tg=webhook");
  await tgApi("setMyCommands", { commands: [{ command: "start", description: "Подключить уведомления" }, { command: "stop", description: "Отключить уведомления" }] });
  const cur = await loadRules(sb);
  await sb.from("settings").update({ rules: normalizeRules({ ...cur, tg: { ...(cur.tg as any), bot: me.result.username } }) }).eq("id", 1);
  revalidatePath("/admin/rules");
  redirect("/admin/rules?tg=ready");
}

export async function tgTest() {
  const { profile } = await requireAdmin();
  const { data: p } = await serviceClient().from("profiles").select("*").eq("id", profile.id).single();
  const ok = await tgSendTo((p as any)?.tg_chat_id, "Проверка: бот «Матрёшки» пишет вам. Всё работает ✅");
  redirect(`/admin/rules?tg=${ok ? "sent" : "nochat"}`);
}
