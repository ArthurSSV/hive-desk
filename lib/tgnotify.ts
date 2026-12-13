// Telegram-бот: то, что не привязано к одному счёту. Вызывается в конце общей синхронизации (раз в 10 минут).
// Без токена, без миграции 018 или пока никто не подключил бота — ничего не делает.
import type { SupabaseClient } from "@supabase/supabase-js";
import { dayKey } from "./engine";
import type { Rules } from "./rules";
import { tgReady, tgSendTo, appUrl } from "./telegram";

type P = { id: string; name: string; role: string; is_trader?: boolean; tg_chat_id?: number | null; left_at?: string | null };

/** Отметка «уже сделано»: true — только у первого, кто её поставил. */
async function claim(sb: SupabaseClient, key: string) {
  const { error } = await sb.from("tg_state").insert({ key });
  return !error;
}

const sg = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
const ru = (d: string) => d.slice(8, 10) + "." + d.slice(5, 7);

export async function tgTick(sb: SupabaseClient, rules: Rules, log: (s: string) => void) {
  const cfg = rules.tg;
  if (!tgReady() || !cfg?.bot) return;
  const { data: all, error } = await sb.from("profiles").select("*");
  if (error || !all) return;
  const people = all as P[];
  const linked = people.filter(p => p.tg_chat_id && !(p.role !== "admin" && p.left_at));
  if (!linked.length) return;
  const admins = linked.filter(p => p.role === "admin");
  const isTrader = (p: P) => (p.role !== "admin" || !!p.is_trader) && !(p.role !== "admin" && p.left_at);
  let sent = 0;

  // 1. Копии колокольчика — админам. Первый запуск только запоминает, откуда начинать.
  if (cfg.bell && admins.length) {
    const { data: st } = await sb.from("tg_state").select("val").eq("key", "bell").maybeSingle();
    if (!st) {
      const { data: top } = await sb.from("notifications").select("id").order("id", { ascending: false }).limit(1);
      await sb.from("tg_state").upsert({ key: "bell", val: String(top?.[0]?.id ?? 0) });
    } else {
      const { data: rows } = await sb.from("notifications").select("id,text,link").gt("id", Number(st.val) || 0).order("id").limit(30);
      if (rows?.length) {
        for (const n of rows) for (const a of admins) if (await tgSendTo(a.tg_chat_id, `🔔 ${n.text}${n.link ? `\n${appUrl()}${n.link}` : ""}`)) sent++;
        await sb.from("tg_state").upsert({ key: "bell", val: String(rows[rows.length - 1].id), at: new Date().toISOString() });
      }
    }
  }

  // Дальше — по торговым дням, в заданный час по часовому поясу торгового дня
  const now = new Date(), today = dayKey(now, rules.tz);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: rules.tz, hour: "2-digit", hourCycle: "h23" }).format(now));
  const dow = new Date(today + "T12:00:00Z").getUTCDay();
  if (dow === 0 || dow === 6) { if (sent) log(`tg: ${sent} сообщ.`); return; }
  const wantJ = cfg.journal && hour >= cfg.journalHour, wantS = cfg.summary && hour >= cfg.summaryHour;
  if (!wantJ && !wantS) { if (sent) log(`tg: ${sent} сообщ.`); return; }

  // Счета, которые сейчас в челлендже
  const { data: accs } = await sb.from("ctrader_accounts").select("*").eq("active", true);
  const inGame = (accs || []).filter((a: any) => !a.archived && !a.removed);
  const byId = new Map(people.map(p => [p.id, p]));
  const live = inGame.filter((a: any) => { const p = byId.get(a.user_id); return p && isTrader(p); });
  const { data: stats } = live.length ? await sb.from("daily_stats").select("account_id,user_id,pnl,pnl_pct,trades,end_balance").eq("day", today).in("account_id", live.map((a: any) => a.id)) : { data: [] as any[] };
  const S = (stats || []) as { account_id: number; user_id: string; pnl: number; pnl_pct: number; trades: number; end_balance: number | null }[];

  // 2. Напоминание о дневнике: торговал сегодня, а дневник пуст. Один раз за день.
  if (wantJ && await claim(sb, `journal:${today}`)) {
    const traded = new Set(S.filter(r => Number(r.trades) > 0).map(r => r.user_id));
    const ids = linked.filter(p => isTrader(p) && traded.has(p.id)).map(p => p.id);
    if (ids.length) {
      const { data: done } = await sb.from("journal").select("user_id").eq("day", today).in("user_id", ids);
      const has = new Set((done || []).map((j: any) => j.user_id));
      for (const id of ids) if (!has.has(id)) {
        const p = byId.get(id)!;
        if (await tgSendTo(p.tg_chat_id, `📝 ${p.name || "Трейдер"}, заполните дневник за ${ru(today)}: настрой, план дня и торговля по ТС. Это 1 минута.\n${appUrl()}/dashboard`)) sent++;
      }
    }
  }

  // 3. Итоги дня группы — всем, кто подключил бота; трейдеру ещё и его место
  if (wantS && S.length && await claim(sb, `summary:${today}`)) {
    const rows = S.map(r => ({ ...r, pct: Number(r.pnl_pct) || 0, name: byId.get(r.user_id)?.name || "—" })).sort((a, b) => b.pct - a.pct);
    const pnl = rows.reduce((s, r) => s + Number(r.pnl || 0), 0), base = rows.reduce((s, r) => s + (Number(r.end_balance || 0) - Number(r.pnl || 0)), 0);
    const gp = base > 0 ? pnl / base * 100 : 0, plus = rows.filter(r => r.pct > 0).length, minus = rows.filter(r => r.pct < 0).length, trades = rows.reduce((s, r) => s + Number(r.trades || 0), 0);
    const top = rows.filter(r => r.pct > 0).slice(0, 3).map((r, i) => `${i + 1}. ${r.name} ${sg(r.pct)}`).join("\n");
    const head = `📊 Итоги дня ${ru(today)}\nГруппа: ${sg(gp)} · в плюсе ${plus}, в минусе ${minus} · сделок ${trades}${top ? `\n\nЛучшие:\n${top}` : ""}`;
    for (const p of linked) {
      const i = rows.findIndex(r => r.user_id === p.id);
      const me = i >= 0 ? `\n\nВы: ${sg(rows[i].pct)} · ${i + 1} место из ${rows.length}` : "";
      if (await tgSendTo(p.tg_chat_id, `${head}${me}\n${appUrl()}/dashboard`)) sent++;
    }
  }
  if (sent) log(`tg: ${sent} сообщ.`);
}
