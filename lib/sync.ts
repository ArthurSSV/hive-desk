// Синхронизация: cTrader → deals → daily_stats → статус счёта → Telegram.
import type { SupabaseClient } from "@supabase/supabase-js";
import { CTraderConnection, mapDeal, refreshToken, accessOf } from "./ctrader";
import { computeAccount, dayKey } from "./engine";
import { buildPositions, chartWindow, minEquityByDay, type RawDeal } from "./equity";
import { normalizeRules, PHASE_LABEL, type Rules } from "./rules";
import { sendTelegram, tgSendTo, appUrl } from "./telegram";
import { tgTick } from "./tgnotify";
import { fetchAll } from "./fetchAll";

type Account = {
  id: number; user_id: string; ctid_trader_account_id: number; is_live: boolean; phase: number;
  initial_balance: number | null; status: string; created_at: string; access_rights?: string | null; manual_failed?: boolean | null; status_day?: string | null;
};

const HISTORY_DAYS = 120;

// Токены в пределах одного запуска: у трейдера с несколькими счетами читаем один раз
let tokenCache: Map<string, any> | null = null;
async function validToken(sb: SupabaseClient, userId: string, force = false): Promise<string> {
  let t = !force ? tokenCache?.get(userId) : null, error: any = null;
  if (!t) { ({ data: t, error } = await sb.from("ctrader_tokens").select("*").eq("user_id", userId).single()); if (t) tokenCache?.set(userId, t); }
  if (error || !t) throw new Error("Нет токена cTrader: трейдеру нужно заново подключить счёт");
  if (!force && new Date(t.expires_at).getTime() - Date.now() > 3 * 24 * 3600 * 1000) return t.access_token;
  let n;
  try { n = await refreshToken(t.refresh_token); }
  catch { throw new Error("Доступ cTrader устарел: трейдеру нужно нажать «Обновить доступ cTrader» и отметить этот счёт"); }
  tokenCache?.delete(userId);
  await sb.from("ctrader_tokens").update({
    access_token: n.accessToken, refresh_token: n.refreshToken,
    expires_at: new Date(Date.now() + n.expiresIn * 1000).toISOString(), updated_at: new Date().toISOString(),
  }).eq("user_id", userId);
  return n.accessToken;
}

export async function loadRules(sb: SupabaseClient): Promise<Rules> {
  const { data } = await sb.from("settings").select("rules").eq("id", 1).single();
  return normalizeRules(data?.rules);
}

/** Открывает соединение cTrader и авторизует счёт (с повтором после обновления токена). */
export async function openAccount(sb: SupabaseClient, acc: Pick<Account, "user_id" | "is_live" | "ctid_trader_account_id">): Promise<CTraderConnection> {
  let token = await validToken(sb, acc.user_id);
  const c = await new CTraderConnection(acc.is_live).open();
  try {
    await c.appAuth();
    try { await c.accountAuth(acc.ctid_trader_account_id, token); }
    catch (e: any) {
      if (!/ACCESS_TOKEN|NOT_AUTHORIZED|ACCOUNT_NOT/i.test(e.message)) throw e;
      // Токен мог смениться при повторном подключении — обновляем и пробуем ещё раз
      token = await validToken(sb, acc.user_id, true);
      try { await c.accountAuth(acc.ctid_trader_account_id, token); }
      catch { throw new Error("Нет доступа к счёту в cTrader: трейдеру нужно нажать «Обновить доступ cTrader» и отметить этот счёт"); }
    }
    return c;
  } catch (e) { c.close(); throw e; }
}

/** Тянет новые сделки одного счёта из cTrader. */
/** full = false: лёгкий режим крона. Если со времени прошлого запуска ничего не изменилось
 *  (нет новых сделок, открытых позиций, смены баланса, прав и дня) — свечи, ордера и пересчёт пропускаются. */
type SyncState = { last_ts: string | null; missing: number; last_day: string | null; recent: (number | string)[] | null };
async function pullDeals(sb: SupabaseClient, acc: Account, full = true, tz = "UTC", st?: SyncState, touch?: (id: number) => void): Promise<{ initial: number | null; changed: boolean }> {
  const c = await openAccount(sb, acc);
  try {
    const trader = await c.trader(acc.ctid_trader_account_id);
    const md = trader.moneyDigits ?? 2;
    const balance = Number(trader.balance) / Math.pow(10, md);

    // Состояние счёта: из общего запроса sync_state (миграция 016) или отдельными запросами
    let last: { exec_ts: string }[] | null, missing: number | null;
    if (st) { last = st.last_ts ? [{ exec_ts: st.last_ts }] : []; missing = Number(st.missing) || 0; }
    else {
      ({ data: last } = await sb.from("deals").select("exec_ts").eq("account_id", acc.id).order("exec_ts", { ascending: false }).limit(1));
      // Старые сделки без лота/символа перезагружаем целиком (один раз после обновления)
      ({ count: missing } = await sb.from("deals").select("deal_id", { count: "exact", head: true }).eq("account_id", acc.id).or("lots.is.null,and(is_close.eq.true,conv.is.null),and(is_close.eq.false,net_profit.neq.0)"));
    }
    const from = last?.[0] && !missing ? new Date(last[0].exec_ts).getTime() - 3600_000 : Date.now() - HISTORY_DAYS * 86400_000;
    const raw = await c.deals(acc.ctid_trader_account_id, from, Date.now());
    const all = raw
      .map(d => mapDeal(d, md))
      .filter(d => d.status === undefined || d.status === 2 || d.status === 3 || d.status === "FILLED" || d.status === "PARTIALLY_FILLED");
    // Сделки из окна «последний час», которые уже сохранены, повторно не пишем и названия символов для них не грузим
    let mapped = all;
    if (last?.[0] && !missing && all.length) {
      const known = st ? (st.recent || []).map(deal_id => ({ deal_id })) : (await sb.from("deals").select("deal_id").eq("account_id", acc.id).in("deal_id", all.map(d => d.deal_id))).data;
      const k = new Set((known || []).map((x: any) => String(x.deal_id)));
      mapped = all.filter(d => !k.has(String(d.deal_id)));
    }
    const access = accessOf(trader.accessRights);
    const open = await c.openPositions(acc.ctid_trader_account_id).catch(() => [] as any[]);
    const today = dayKey(new Date(), tz), wdToday = new Date(today + "T12:00:00Z").getUTCDay();
    const { data: lastDay } = st ? { data: [{ day: st.last_day }] } : await sb.from("daily_stats").select("day").eq("account_id", acc.id).order("day", { ascending: false }).limit(1);
    // Открытая позиция сама по себе меняет только эквити дня — её освежаем раз в 15 минут, а не каждый запуск
    const openTick = open.length > 0 && new Date().getUTCMinutes() % 15 < 5;
    const changed = full || mapped.length > 0 || !!missing || openTick || acc.initial_balance == null
      || !(Math.abs(balance - Number((acc as any).balance)) < 0.005) || access !== (acc.access_rights || "full")
      || (wdToday !== 0 && wdToday !== 6 && lastDay?.[0]?.day !== today); // строки дней — только будни: новый будний день пересчитываем
    if (!changed) {
      // Отметку «синхронизирован» ставим пачкой в конце запуска
      if (touch) touch(acc.id);
      else await sb.from("ctrader_accounts").update({ last_synced_at: new Date().toISOString(), sync_error: null }).eq("id", acc.id);
      return { initial: acc.initial_balance, changed: false };
    }
    const ids = [...new Set(mapped.map(d => d.symbol_id).filter((x): x is number => x != null))];
    const names = ids.length ? await c.symbolNames(acc.ctid_trader_account_id).catch(() => new Map<number, string>()) : new Map<number, string>();
    const lotSz = ids.length ? await c.lotSizes(acc.ctid_trader_account_id, ids).catch(() => new Map<number, number>()) : new Map<number, number>();
    const rows = mapped.map(({ status, ...d }) => {
      const ls = d.symbol_id != null ? lotSz.get(d.symbol_id) : undefined;
      return {
        ...d, account_id: acc.id, user_id: acc.user_id,
        symbol: d.symbol_id != null ? names.get(d.symbol_id) ?? null : null,
        lots: d.volume != null && ls ? Math.round((d.volume / ls) * 100) / 100 : d.volume != null ? Math.round((d.volume / 100 / 100000) * 100) / 100 : null,
      };
    });
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await sb.from("deals").upsert(rows.slice(i, i + 500), { onConflict: "deal_id" });
      if (error) throw error;
    }
    await pullBars(sb, c, acc);
    // Стопы и тейки — для аналитики «Стоп и RR». Любая ошибка здесь не должна ломать синхронизацию.
    try { await pullMeta(sb, c, acc, from); } catch (e: any) { console.warn(`position_meta ${acc.id}: ${e?.message || e}`); }
    // Если начальный баланс не задан — восстанавливаем его по текущему балансу и сумме всех сделок
    let initial = acc.initial_balance;
    if (initial == null) {
      const all = await fetchAll<any>(() => sb.from("deals").select("net_profit,deal_id").eq("account_id", acc.id).order("deal_id"));
      const sum = (all || []).reduce((a, d) => a + Number(d.net_profit), 0);
      initial = Math.round((balance - sum) * 100) / 100;
    }
    acc.access_rights = access;
    const upd = { balance, initial_balance: initial, last_synced_at: new Date().toISOString(), sync_error: null };
    // Колонка access_rights появляется после миграции 010 — без неё синхронизация работает как раньше
    const { error: e1 } = await sb.from("ctrader_accounts").update({ ...upd, access_rights: access }).eq("id", acc.id);
    if (e1) await sb.from("ctrader_accounts").update(upd).eq("id", acc.id);
    return { initial, changed: true };
  } finally { c.close(); }
}

const isBuy = (s: any) => s === 1 || s === "BUY";
const typeOf = (t: any) => (typeof t === "string" ? t : ({ 1: "MARKET", 2: "LIMIT", 3: "STOP", 4: "STOP_LOSS_TAKE_PROFIT", 5: "MARKET_RANGE", 6: "STOP_LIMIT" } as Record<number, string>)[t] || "");

/** Стоп, тейк и выходы позиций: из истории ордеров и из открытых позиций. */
async function pullMeta(sb: SupabaseClient, c: CTraderConnection, acc: Account, fromMs: number) {
  // Колонки exits/raw появляются после миграции 013 — без неё работаем как раньше
  const metaQ = (cols: string) => fetchAll<any>(() => sb.from("position_meta").select(cols).eq("account_id", acc.id).order("position_id")).then(data => ({ data, error: null as any }), error => ({ data: null as any, error }));
  let { data: have, error } = await metaQ("position_id,sl,tp,sl_source,close_reason,exits");
  const v13 = !error;
  if (error) ({ data: have, error } = await metaQ("position_id,sl,tp,sl_source,close_reason"));
  if (error) return; // миграция 012 ещё не выполнена
  const { count } = await sb.from("deals").select("deal_id", { count: "exact", head: true }).eq("account_id", acc.id);
  // Всю историю счёта берём в первый раз и один раз после миграции 013, дальше — только свежие ордера
  // v:2 — выходы, размеченные по уровням стопа и тейка из закрывающего ордера; старую разметку пересчитываем один раз
  const full = !(have || []).length || (v13 && !(have || []).some((h: any) => Array.isArray(h.exits) && h.exits.some((e: any) => e.v === 2)));
  const since = full && count ? Date.now() - HISTORY_DAYS * 86400_000 : fromMs;
  const meta = new Map<number, any>((have || []).map((h: any) => [Number(h.position_id), { ...h }]));
  const touch = new Set<number>();
  const get = (id: number) => { if (!meta.has(id)) meta.set(id, { position_id: id, sl: null, tp: null, sl_source: null, close_reason: null, exits: null }); touch.add(id); return meta.get(id); };
  const rel = (o: any, v: any, sign: number) => { const p = Number(o.executionPrice); return v != null && p ? p + (sign * Number(v)) / 100000 : null; };
  const closing = new Map<number, any[]>();

  for (const o of await c.orders(acc.ctid_trader_account_id, since, Date.now())) {
    const pid = o.positionId != null ? Number(o.positionId) : null; if (pid == null) continue;
    const m = get(pid), buy = isBuy(o.tradeData?.tradeSide), status = String(o.orderStatus ?? "");
    if (o.closingOrder) {
      if (!/FILLED|^2$/.test(status) && status !== "") continue;
      if (!closing.has(pid)) closing.set(pid, []);
      closing.get(pid)!.push(o);
    } else if (m.sl_source !== "order") {
      // Стоп у рыночного ордера задаётся относительно цены исполнения (в 1/100000 цены)
      const sl = o.stopLoss != null ? Number(o.stopLoss) : rel(o, o.relativeStopLoss, buy ? -1 : 1);
      const tp = o.takeProfit != null ? Number(o.takeProfit) : rel(o, o.relativeTakeProfit, buy ? 1 : -1);
      if (sl != null || tp != null) { m.sl = sl ?? m.sl; m.tp = tp ?? m.tp; m.sl_source = "order"; }
    }
  }
  // Выходы позиции по закрывающим ордерам: тейк, стоп, стоп-аут или вручную
  for (const [pid, list] of closing) {
    const m = get(pid);
    list.sort((x, y) => Number(x.utcLastUpdateTimestamp || 0) - Number(y.utcLastUpdateTimestamp || 0));
    const exits = list.map(o => {
      const t = typeOf(o.orderType), price = o.executionPrice != null ? Number(o.executionPrice) : null;
      // В закрывающем ордере стоп/тейк cTrader отдаёт ОБА уровня: stopPrice (или stopLoss) — стоп, limitPrice (или takeProfit) — тейк.
      // Что сработало — смотрим, к какому уровню ближе цена исполнения.
      const slLvl = o.stopPrice ?? o.stopLoss ?? null, tpLvl = o.limitPrice ?? o.takeProfit ?? null;
      let kind = "manual";
      if (o.isStopOut) kind = "stopout";
      else if (t === "LIMIT") kind = "tp";                       // частичный тейк лимитным ордером
      else if (t === "STOP_LOSS_TAKE_PROFIT") {
        if (price != null && slLvl != null && tpLvl != null) kind = Math.abs(price - Number(tpLvl)) < Math.abs(price - Number(slLvl)) ? "tp" : "sl";
        else kind = tpLvl != null && slLvl == null ? "tp" : "sl";
      }
      // Тейк, поставленный после входа, есть в закрывающем ордере — это и есть последний тейк позиции
      if (tpLvl != null) m.tp = Number(tpLvl);
      return { ts: Number(o.utcLastUpdateTimestamp || 0), price, kind, sl: slLvl != null ? Number(slLvl) : null, tp: tpLvl != null ? Number(tpLvl) : null, v: 2 };
    });
    m.exits = exits;
    m.close_reason = exits.some(e => e.kind === "stopout") ? "stopout" : exits.some(e => e.kind === "tp" || e.kind === "sl") ? "sltp" : "manual";
    // Сырые ордера — для проверки, в каких полях cTrader отдаёт цену срабатывания (без лишних данных)
    m.raw = list.map(o => ({ orderType: o.orderType, orderStatus: o.orderStatus, closingOrder: o.closingOrder, isStopOut: o.isStopOut, executionPrice: o.executionPrice,
      limitPrice: o.limitPrice, stopPrice: o.stopPrice, stopLoss: o.stopLoss, takeProfit: o.takeProfit, relativeStopLoss: o.relativeStopLoss, relativeTakeProfit: o.relativeTakeProfit, ts: o.utcLastUpdateTimestamp }));
  }
  // Тейк, поставленный после входа, видно только у открытой позиции: запоминаем последний перед закрытием.
  // Стоп — первый увиденный (риск считаем по первоначальному).
  for (const p of await c.openPositions(acc.ctid_trader_account_id)) {
    const pid = Number(p.positionId), m = get(pid);
    if (m.sl == null && p.stopLoss != null) { m.sl = Number(p.stopLoss); m.sl_source = m.sl_source || "open"; }
    if (p.takeProfit != null) m.tp = Number(p.takeProfit);
  }
  const rows = [...touch].map(id => {
    const { raw, exits, ...r } = meta.get(id);
    return { ...r, ...(v13 ? { exits: exits ?? null, raw: raw ?? null } : {}), account_id: acc.id, user_id: acc.user_id, updated_at: new Date().toISOString() };
  });
  for (let i = 0; i < rows.length; i += 500) await sb.from("position_meta").upsert(rows.slice(i, i + 500), { onConflict: "account_id,position_id" });
}

const DEAL_COLS = "position_id,symbol_id,symbol,side,volume,exec_ts,is_close,price,entry_price,conv,net_profit,lots";

/** Догружает свечи для новых и ещё открытых позиций (для графика и эквити). */
async function pullBars(sb: SupabaseClient, c: CTraderConnection, acc: Account) {
  // все сделки счёта страницами: одним запросом Supabase отдаёт не больше 1000 строк
  const deals = await fetchAll<any>(() => sb.from("deals").select(DEAL_COLS + ",deal_id").eq("account_id", acc.id).order("exec_ts").order("deal_id"));
  const positions = buildPositions((deals || []) as RawDeal[]);
  const have = await fetchAll<any>(() => sb.from("position_bars").select("position_id,closed,updated_at").eq("account_id", acc.id).order("position_id"));
  const saved = new Map((have || []).map(h => [Number(h.position_id), h]));
  const sym = new Map((deals || []).map((d: any) => [Number(d.position_id), d.symbol]));
  let redo = 0;
  for (const p of positions) {
    const w = chartWindow(p);
    // Свечи окончательные, только когда загружено всё окно: сделка и поле справа после выхода.
    // Раньше их фиксировали сразу после закрытия, и график обрывался до точки выхода — такие догружаем.
    const full = p.closeMs != null && w.to >= w.end + w.pad - 1;
    const h = saved.get(p.id);
    if (h?.closed && Date.parse(h.updated_at) >= w.end + w.pad) continue;
    if (h?.closed && redo++ >= 15) continue; // старые обрывы — понемногу за каждый запуск, чтобы не упереться в лимиты cTrader
    const bars = await c.trendbars(acc.ctid_trader_account_id, p.symbolId, w.period, Math.floor(w.from), Math.floor(w.to));
    const { error } = await sb.from("position_bars").upsert({
      account_id: acc.id, position_id: p.id, user_id: acc.user_id, symbol: sym.get(p.id) ?? null,
      period: w.label, bars, closed: full, updated_at: new Date().toISOString(),
    });
    if (error) throw error;
  }
}

/** Пересчитывает дневную статистику и статус счёта по уже сохранённым сделкам. */
/** recent = true: свечи грузим только для позиций последних дней, минимум эквити прошлых дней берём из уже посчитанного
 *  (свечи — самая тяжёлая часть, при полном пересчёте каждый раз читалась вся история). */
export async function recompute(sb: SupabaseClient, acc: Account, rules: Rules, initial: number, recent = false) {
  // все сделки счёта страницами: одним запросом Supabase отдаёт не больше 1000 строк
  const deals = await fetchAll<any>(() => sb.from("deals").select(DEAL_COLS + ",deal_id").eq("account_id", acc.id).order("exec_ts").order("deal_id"));
  const { data: journal } = await sb.from("journal").select("*").eq("user_id", acc.user_id);
  const positions = buildPositions((deals || []) as RawDeal[]);
  const cutoffMs = Date.now() - 4 * 86400_000;
  let prevMin = new Map<string, number>(), barIds: number[] | null = null;
  if (recent) {
    const { data: prev } = await sb.from("daily_stats").select("day,min_equity").eq("account_id", acc.id);
    prevMin = new Map((prev || []).filter((r: any) => r.min_equity != null).map((r: any) => [r.day, Number(r.min_equity)]));
    const ids = positions.filter(p => p.closeMs == null || p.closeMs >= cutoffMs - 86400_000).map(p => p.id);
    // Если прошлых расчётов нет — считаем всё
    if (prevMin.size) barIds = ids.length ? ids : [-1];
  }
  // свечи тяжёлые — страницами поменьше; без ограничения в 1000 позиций
  const pb: any[] = [];
  if (barIds) for (let i = 0; i < barIds.length; i += 300) pb.push(...await fetchAll<any>(() => sb.from("position_bars").select("position_id,bars").eq("account_id", acc.id).in("position_id", barIds!.slice(i, i + 300)).order("position_id"), 300));
  else pb.push(...await fetchAll<any>(() => sb.from("position_bars").select("position_id,bars").eq("account_id", acc.id).order("position_id"), 300));
  const today = dayKey(new Date(), rules.tz), cutoffDay = dayKey(new Date(cutoffMs), rules.tz);
  const minEquity = minEquityByDay({
    initial, deals: (deals || []) as RawDeal[], positions,
    bars: new Map((pb || []).map((b: any) => [Number(b.position_id), b.bars as number[][]])), tz: rules.tz,
  });
  // Дни до окна пересчёта — из прошлого расчёта (их свечи не загружались)
  for (const [day, v] of prevMin) if (day < cutoffDay) minEquity.set(day, v);
  const res = computeAccount({
    phase: acc.phase, initialBalance: initial, deals: (deals || []) as any, journal: (journal || []) as any,
    rules, startDay: dayKey(new Date(acc.created_at), rules.tz), today, minEquity,
  });
  await sb.from("daily_stats").delete().eq("account_id", acc.id);
  const rows = res.days.map(d => ({
    account_id: acc.id, user_id: acc.user_id, day: d.day, pnl: d.pnl, pnl_pct: d.pnl_pct, total_pct: d.total_pct,
    end_balance: d.end_balance, trades: d.trades, max_lot: d.max_lot, level: d.level, flags: d.flags, breach: d.breach,
    day_loss_pct: d.day_loss_pct, dd_pct: d.dd_pct, min_equity: minEquity.get(d.day) ?? null,
  }));
  for (let i = 0; i < rows.length; i += 500) { const { error } = await sb.from("daily_stats").insert(rows.slice(i, i + 500)); if (error) throw error; }
  // Сигнал от самого cTrader: проп отключил торговлю. По нашим расчётам счёт ещё «жив»
  // (минутные свечи могли не поймать касание лимита) — доверяем брокеру.
  // Но одного сигнала мало: на выходных проп переводит в «только закрытие» ВСЕ счета.
  // Поэтому Failed по сигналу — только если счёт был у самой границы лимита (в пределах 0.5%),
  // и на выходных новых Failed по сигналу не ставим (уже поставленный в будни — сохраняем).
  const access = acc.access_rights || "full", lastDay = res.days[res.days.length - 1];
  const lastTradedRow = [...res.days].reverse().find(d => d.traded);
  const lastTraded = lastTradedRow?.day ?? lastDay?.day ?? today;
  if (res.status === "active" && access !== "full" && lastDay) {
    const target = acc.phase === 1 ? rules.p1 : acc.phase === 2 ? rules.p2 : null;
    const now = new Date(), wd = now.getUTCDay(), weekend = wd === 6 || wd === 0 || (wd === 5 && now.getUTCHours() >= 20);
    const maxDD = Math.max(0, ...res.days.map(d => d.dd_pct));
    const nearLimit = maxDD >= rules.max - 0.5 || (lastTradedRow?.day_loss_pct ?? 0) >= rules.daily - 0.5;
    if (!weekend && target != null && lastDay.total_pct >= target) { res.status = "passed"; res.statusDay = lastTraded; }
    else if (nearLimit && (!weekend || acc.status === "failed")) { res.status = "failed"; res.statusDay = lastTraded; }
  }
  // Ручная отметка админа: проп закрыл счёт по причине, которую по цифрам не увидеть
  if (acc.manual_failed && res.status !== "failed") { res.status = "failed"; res.statusDay = acc.status === "failed" && acc.status_day ? acc.status_day : lastTraded; }
  await sb.from("ctrader_accounts").update({ status: res.status, status_day: res.statusDay }).eq("id", acc.id);
  return { res, today, wasStatus: acc.status };
}

async function notify(sb: SupabaseClient, acc: Account, out: Awaited<ReturnType<typeof recompute>>, rules?: Rules) {
  const last = out.res.days[out.res.days.length - 1];
  if (!last) return;
  const { data: p } = await sb.from("profiles").select("*").eq("id", acc.user_id).single();
  const who = `${p?.name || "Трейдер"} · ${PHASE_LABEL[acc.phase]}`;
  // mine — то же событие лично трейдеру (если он подключил бота)
  const events: { level: string; text: string; mine?: string }[] = [];
  const sg = (v: number) => `${v > 0 ? "+" : ""}${v}%`;
  if (out.res.status !== out.wasStatus && out.res.status !== "active")
    events.push(out.res.status === "failed"
      ? { level: "failed", text: `⛔ ${who}: счёт закрыт (${last.flags[0]?.t || "лимит"})`, mine: `⛔ Ваш счёт (${PHASE_LABEL[acc.phase]}) закрыт: ${last.flags[0]?.t || "сработал лимит"}.
Напишите куратору — разберём, что пошло не так.` }
      : { level: "passed", text: `✅ ${who}: цель фазы выполнена`, mine: `✅ Поздравляем! Цель ${PHASE_LABEL[acc.phase]} выполнена: ${sg(last.total_pct)}.
Когда получите новый счёт, подключите его в кабинете.` });
  const prev = out.res.days[out.res.days.length - 2];
  const ICON: Record<string, string> = { red: "🔴 Буксир", yellow: "🟡 Предупреждение", green: "🟢 Цель близко" };
  if (last.day === out.today && ICON[last.level] && last.level !== prev?.level)
    events.push({ level: "zone-" + last.level, text: `${ICON[last.level]} · ${who}\nРезультат фазы ${last.total_pct > 0 ? "+" : ""}${last.total_pct}%${last.flags.length ? "\n" + last.flags.map(f => "• " + f.t).join("\n") : ""}`,
      mine: `${ICON[last.level]}: результат фазы ${sg(last.total_pct)}.${last.level === "red" ? "\nСтоп. Не торгуйте до разговора с куратором." : last.level === "yellow" ? "\nСнизьте риск и перечитайте свою методичку." : "\nЦель близко — не рискуйте лишним."}` });
  const redFlags = last.flags.filter(f => f.lv === "red");
  if (last.day === out.today && redFlags.length)
    events.push({ level: "flags", text: `⚠️ ${who}\n${redFlags.map(f => "• " + f.t).join("\n")}`, mine: `⚠️ Внимание по вашему счёту:\n${redFlags.map(f => "• " + f.t).join("\n")}\nДневной лимит — ${rules?.daily ?? 5}%. Остановитесь на сегодня.` });
  const personal = !!(rules?.tg?.events && (p as any)?.tg_chat_id && !(p as any)?.left_at);
  for (const e of events) {
    const { error } = await sb.from("alerts_sent").insert({ account_id: acc.id, day: last.day, level: e.level });
    if (error) continue; // уже отправленное за этот день — пропускаем
    await sendTelegram(e.text);
    if (personal && e.mine) await tgSendTo((p as any).tg_chat_id, `${e.mine}\n\n${appUrl()}/dashboard`);
  }
}

/** Синхронизирует все активные счета (или счета одного трейдера). */
/** budgetMs — лимит времени: счета идут от давно не обновлявшихся, остальные подождут следующего запуска. */
/** Выходные (пт 21:00 — вс 21:00 UTC): рынок закрыт — крон синхронизирует раз в час, первым запуском часа. */
export function weekendSkip(now = new Date()) {
  const wd = now.getUTCDay(), h = now.getUTCHours();
  const weekend = wd === 6 || (wd === 0 && h < 21) || (wd === 5 && h >= 21);
  return weekend && now.getUTCMinutes() >= 5;
}

/** light — режим крона: полная синхронизация раз в час (первый запуск часа), в остальное время только при изменениях. */
export async function syncAll(sb: SupabaseClient, opts: { userId?: string; log?: (s: string) => void; budgetMs?: number; concurrency?: number; light?: boolean } = {}) {
  const log = opts.log || (() => {});
  // Полная синхронизация: по кнопке, по расписанию GitHub и раз в 6 часов в лёгком режиме
  const nowD = new Date(), full = !opts.light || (nowD.getUTCHours() % 6 === 0 && nowD.getUTCMinutes() < 5);
  const t0 = Date.now();
  tokenCache = new Map();
  const rules = await loadRules(sb);
  let q = sb.from("ctrader_accounts").select("*").eq("active", true).order("last_synced_at", { ascending: true, nullsFirst: true });
  if (opts.userId) q = q.eq("user_id", opts.userId);
  const { data: accounts, error } = await q;
  if (error) throw error;
  let ok = 0, failed = 0, skipped = 0;
  // Вышедшие из челленджа: счёт синхронизируется до дня выхода включительно (без миграции 017 — никого)
  const today = dayKey(new Date(), rules.tz);
  const { data: leftRows } = await sb.from("profiles").select("id,left_at").not("left_at", "is", null);
  const gone = new Set((leftRows || []).filter((p: any) => String(p.left_at) < today).map((p: any) => p.id as string));
  const queue = ((accounts || []) as Account[]).filter(a => !gone.has(a.user_id));
  if (gone.size) log(`вышли из челленджа, пропуск: ${((accounts || []) as Account[]).length - queue.length}`);
  // Лёгкий режим: состояние всех счетов одним запросом (без миграции 016 — по-старому)
  const state = new Map<number, SyncState>(), touched: number[] = [];
  if (opts.light && !full) {
    const { data, error: se } = await sb.rpc("sync_state");
    if (!se) for (const r of (data || []) as any[]) state.set(Number(r.account_id), r);
  }
  const one = async (acc: Account) => {
    try {
      let initial = acc.initial_balance, changed = full;
      if (acc.status === "active" || initial == null) ({ initial, changed } = await pullDeals(sb, acc, full, rules.tz, state.get(acc.id), state.size ? id => touched.push(id) : undefined));
      if (!changed) { ok++; log(`=   ${acc.ctid_trader_account_id} без изменений`); return; }
      const out = await recompute(sb, acc, rules, Number(initial), !full);
      await notify(sb, acc, out, rules);
      const L = out.res.days[out.res.days.length - 1];
      ok++; log(`ok  ${acc.ctid_trader_account_id} ${out.res.status} ${out.res.days.length}d total=${L?.total_pct ?? 0}% dd=${L?.dd_pct ?? 0}% start=${initial}`);
    } catch (e: any) {
      failed++; log(`err ${acc.ctid_trader_account_id}: ${e.message}`);
      await sb.from("ctrader_accounts").update({ sync_error: String(e.message).slice(0, 300), last_synced_at: new Date().toISOString() }).eq("id", acc.id);
    }
  };
  // Несколько счетов параллельно: у каждого своё соединение с cTrader и свой лимит запросов
  const workers = Array.from({ length: Math.max(1, opts.concurrency || 1) }, async () => {
    for (let acc = queue.shift(); acc; acc = queue.shift()) {
      if (opts.budgetMs && Date.now() - t0 > opts.budgetMs) { skipped++; continue; }
      await one(acc);
    }
  });
  await Promise.all(workers);
  if (touched.length) await sb.from("ctrader_accounts").update({ last_synced_at: new Date().toISOString(), sync_error: null }).in("id", touched);
  tokenCache = null;
  if (full && (!opts.budgetMs || Date.now() - t0 < opts.budgetMs)) await syncChain(sb, log).catch(e => log("chain: " + e.message));
  // Telegram: копии колокольчика, напоминание о дневнике, итоги дня (только общий запуск, не кнопка одного трейдера)
  if (!opts.userId) await tgTick(sb, rules, log).catch(e => log("tg: " + e.message));
  return { ok, failed, skipped };
}

/** On-chain: USDC-переводы между кошельком трейдера и адресами FundedHive (необязательно). */
async function syncChain(sb: SupabaseClient, log: (s: string) => void) {
  const key = process.env.ETHERSCAN_API_KEY, firm = (process.env.FUNDEDHIVE_ADDRESSES || "").toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
  if (!key || !firm.length) return;
  const chain = process.env.CHAIN_ID || "1";
  const usdc = process.env.USDC_CONTRACT || "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
  const { data: people } = await sb.from("profiles").select("id,wallet").not("wallet", "is", null);
  for (const p of people || []) {
    const u = `https://api.etherscan.io/v2/api?chainid=${chain}&module=account&action=tokentx&contractaddress=${usdc}&address=${p.wallet}&sort=asc&apikey=${key}`;
    const j = await (await fetch(u)).json();
    if (!Array.isArray(j.result)) continue;
    const rows = j.result
      .filter((t: any) => firm.includes(t.from.toLowerCase()) || firm.includes(t.to.toLowerCase()))
      .map((t: any) => ({
        tx_hash: t.hash, user_id: p.id, kind: firm.includes(t.to.toLowerCase()) ? "pay" : "payout",
        amount: Number(t.value) / Math.pow(10, Number(t.tokenDecimal || 6)), ts: new Date(Number(t.timeStamp) * 1000).toISOString(),
      }));
    if (rows.length) await sb.from("chain_events").upsert(rows, { onConflict: "tx_hash" });
    await new Promise(r => setTimeout(r, 250)); // лимит Etherscan
  }
  log(`chain: ${people?.length || 0} кошельков`);
}
