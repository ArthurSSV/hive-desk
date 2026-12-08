import Link from "next/link";
import { dayKey, nextDayStart, isLateEntry, journalDays } from "@/lib/engine";
import type { traderBundle } from "@/lib/data";
import { saveJournal, syncMe } from "@/app/actions";
import SyncButton from "./SyncButton";
import { Gauge, PhaseTag, Pill, cls, fmtD, sg, usd } from "./ui";
import DealsHistory from "./DealsHistory";
import EquityCurve from "./EquityCurve";
import DayCalendar from "./DayCalendar";
import Analytics from "./Analytics";
import CabinetTabs, { TabLink } from "./CabinetTabs";
import FxDay, { FxTabDot } from "./FxDay";
import { ACCESS_LABEL } from "@/lib/access";
import { viewerTz, tzLabel } from "@/lib/tz";

type B = Awaited<ReturnType<typeof traderBundle>>;

const usd2 = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function TraderView({ b, mode, journalDay, journalSaved, journalError, journalRequired }: { b: B; mode: "self" | "admin"; journalDay?: string; journalSaved?: boolean; journalError?: boolean; journalRequired?: boolean }) {
  const { acc, days, m, rules: R, profile, journal } = b;
  const self = mode === "self";
  // Вышел из челленджа: свой кабинет только на просмотр
  const leftDay = profile && profile.role !== "admin" && profile.left_at ? String(profile.left_at) : null;
  const edit = self && !leftDay;
  const leftNote = self && leftDay ? <div className="w l-yellow notice">Вы вышли из челленджа {leftDay.split("-").reverse().join(".")}. Ваша история доступна для просмотра, подключить счёт и вести дневник больше нельзя.</div> : null;
  if (!acc) return (
    <div className="panel" style={{ display: "grid", gap: 12 }}>
      {leftNote}
      <h1>{self ? (leftDay ? "Счёт не подключён" : "Подключите счёт cTrader") : `${profile?.name || "Трейдер"}: счёт не подключён`}</h1>
      <p className="sub">{self ? "Без подключения мы не видим сделки и не можем считать прогресс." : "Трейдер зарегистрировался, но ещё не выбрал счёт для отслеживания."}</p>
      {edit && <Link prefetch={false} className="btn" href="/connect">Подключить cTrader</Link>}
    </div>
  );
  const init = Number(acc.initial_balance || 0);
  const target = acc.phase === 1 ? R.p1 : acc.phase === 2 ? R.p2 : null;
  const failed = acc.status === "failed";
  const last: any = days[days.length - 1];
  const level = failed ? "failed" : last?.level || "work";
  const leftDaily = R.daily - m.todayLoss, leftMax = R.max - m.maxDD;
  // Дневной лимит как у FundedHive: от баланса на начало дня
  const minBal = m.dayStart * (1 - R.daily / 100), remaining = Math.max(0, m.balanceNow - minBal);
  const floor = init * (1 - R.max / 100), lowEq = m.lowestEq ?? init;
  const shortDay = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: "UTC" });
  const lowAt = m.lowestEq != null && m.lowestEq < init ? (m.lowestEqAt ? shortDay(m.lowestEqAt) : null) : acc.created_at ? "старт " + shortDay(String(acc.created_at).slice(0, 10)) : null;
  const access = acc.access_rights || "full";
  const vtz = viewerTz(), resetAt = nextDayStart(R.tz);
  const reset = resetAt.toLocaleString("ru-RU", { timeZone: vtz, hour: "2-digit", minute: "2-digit" }) + " " + tzLabel(vtz, resetAt);
  const worstAt = m.worstDayLossAt ? new Date(m.worstDayLossAt + "T12:00:00Z").toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: "UTC" }) : null;
  const warns: { lv: string; t: string }[] = [];
  if (failed) warns.push({ lv: "failed", t: acc.manual_failed ? "Счёт закрыт пропом (отмечено админом)." : access !== "full" ? "Счёт закрыт: проп отключил торговлю в cTrader." : "Счёт закрыт по нарушению лимита." });
  else if (acc.status === "passed") warns.push({ lv: "green", t: "Цель фазы выполнена. Когда получите новый счёт, подключите его на странице подключения." });
  else {
    if (leftDaily <= 2) warns.push({ lv: "red", t: `До дневного лимита осталось ${leftDaily.toFixed(1)}%. Лучше закончить день.` });
    if (leftMax <= 4) warns.push({ lv: "red", t: `До общего лимита осталось ${leftMax.toFixed(1)}%. Снизьте объём.` });
    for (const f of (last?.flags || []) as any[]) if (!/лимит|Просадка|Дневной/.test(f.t)) warns.push(f);
  }
  const today = dayKey(new Date(), R.tz);
  const notesById = new Map(journal.map((j: any) => [j.day, j]));
  // Дневник можно заполнить за сегодня и три предыдущих торговых дня; в выходные открыт последний торговый
  const jDays = journalDays(today);
  const jDay = journalDay && jDays.includes(journalDay) ? journalDay : jDays[jDays.length - 1];
  const jt: any = notesById.get(jDay);
  const late = (j: any) => isLateEntry(j.day, j.updated_at, R.tz);
  const lateNote = (j: any) => `заполнено ${fmtD(dayKey(new Date(j.updated_at), R.tz))}`;


  // Последние сделки — по позициям: части (TP1, TP2, стоп) складываются в одну строку
  const positions = (() => {
    const by = new Map<string, { k: string; o: any; closes: any[] }>();
    for (const d of b.deals as any[]) {
      const k = d.position_id != null ? `p${d.position_id}` : `d${d.deal_id}`;
      const g = by.get(k) || { k, o: null, closes: [] };
      if (!d.is_close) { if (!g.o || g.o.exec_ts > d.exec_ts) g.o = d; } else g.closes.push(d);
      by.set(k, g);
    }
    return [...by.values()].filter(g => g.closes.length).map(g => {
      const cs = g.closes.sort((x: any, y: any) => x.exec_ts.localeCompare(y.exec_ts)), last = cs[cs.length - 1];
      const lots = cs.reduce((a: number, d: any) => a + Number(d.lots || 0), 0);
      const exit = lots ? cs.reduce((a: number, d: any) => a + Number(d.price) * Number(d.lots || 0), 0) / lots : Number(last.price);
      return { k: g.k, o: g.o, sym: last.symbol, side: g.o?.side || (last.side === "buy" ? "sell" : "buy"), lots, parts: cs.length,
        pnl: cs.reduce((a: number, d: any) => a + Number(d.net_profit), 0), entry: last.entry_price ?? g.o?.price, exit, ts: last.exec_ts };
    }).sort((x, y) => y.ts.localeCompare(x.ts));
  })();
  const lastDeals = positions.slice(0, 8);
  const pxs = (v: any) => (v == null ? "—" : Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 }));
  const dts = (iso: string) => new Date(iso).toLocaleString("ru-RU", { timeZone: vtz, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const closedCount = positions.length; // закрытых сделок (позиций), а не частей
  const todayOpen = jDays.includes(today), needJournal = edit && !failed && todayOpen && !notesById.has(today);

  const dashboard = (
    <>
      <div className="gauges">
        <Gauge icon="days" k="Прибыльные дни" v={`${m.profitDays} дн.`} sub={`Цель: ${R.minDays} дн.`} pct={(m.profitDays / R.minDays) * 100} col="var(--gold)" note={<><span className="pos">▲ {m.winDays} в плюс</span> · <span className="neg">▼ {m.lossDays} в минус</span> · из {m.tradingDays} торговых<br />В зачёт — прирост от +{R.profitDayPct}% выше стартового баланса</>} />
        <Gauge icon="daily" k="Дневной убыток" v={failed ? "—" : `${m.todayLoss.toFixed(2)}%`} sub={`Допуск: ${R.daily}%`} pct={(m.todayLoss / R.daily) * 100} col={m.todayLoss >= R.redDaily ? "var(--red)" : "var(--gold)"} note={failed ? "Счёт закрыт" : <>
          Итог дня <span className={cls(m.todayPnlPct)}>{sg(m.todayPnlPct)}%</span>{m.todayWorst > 0 ? <> · худшая точка <span className="neg">−{m.todayWorst.toFixed(2)}%</span></> : null}<br />
          Мин. баланс <span className="mono">{usd2(minBal)}</span> · осталось <span className="mono">{usd2(remaining)}</span><br />
          {worstAt ? <>Худший день {m.worstDayLoss.toFixed(2)}% · {worstAt} · </> : null}сброс в {reset}</>} />
        <Gauge icon="max" k="Общая просадка" v={`${m.maxDD.toFixed(2)}%`} sub={`Допуск: ${R.max}%`} pct={(m.maxDD / R.max) * 100} col={m.maxDD >= R.redDD ? "var(--red)" : "var(--gold)"} note={<>
          Мин. эквити <span className="mono">{usd2(lowEq)}</span>{lowAt ? <> · {lowAt}</> : null}<br />
          Граница <span className="mono">{usd2(floor)}</span> · запас <span className="mono">{usd2(Math.max(0, m.balanceNow - floor))}</span><br />
          <span title="Считаем по минутным свечам cTrader — может быть на 0.01–0.05% выше, чем у FundedHive">С учётом открытых позиций, не сбрасывается</span></>} />
        {target != null
          ? <Gauge icon="target" k="Цель прибыли" v={`${sg(m.total)}%`} sub={`Цель: ${target}%`} pct={(m.total / target) * 100} col="var(--green)" note={m.total >= target ? "Цель достигнута" : `Осталось ${(target - m.total).toFixed(2)}% · ${usd((init * (target - m.total)) / 100)}`} />
          : <Gauge icon="target" k="Funded-счёт" v={`${sg(m.total)}%`} pct={100} col="var(--green)" note="Прибыль с начала funded" />}
      </div>
      <div className="row-cur">
        <section className="panel">
          <EquityCurve deals={b.deals} initial={init} totalPct={m.total} target={target} max={R.max} tz={vtz} stats={{ winRate: m.winRate, tradingDays: m.tradingDays, best: m.best, worst: m.worst }} />
        </section>
        <DayCalendar deals={b.deals} initial={init} dayTz={R.tz} today={today} />
      </div>
      <section className="panel"><div className="ph"><h2>Последние сделки</h2><TabLink to="deals">Все сделки →</TabLink></div>
        {lastDeals.length ? <div className="last">{lastDeals.map(x => { const pc = init ? (x.pnl / init) * 100 : 0; return (
          <div key={x.k}><span className={`side ${x.side} s`}>{x.side === "buy" ? "BUY" : "SELL"}</span><span><b>{x.sym || "—"}</b> <span className="lot">{x.lots ? x.lots.toFixed(2) : "—"} лот{x.parts > 1 ? ` · ${x.parts} ${x.parts < 5 ? "части" : "частей"}` : ""}</span></span>
            <span className={`p ${cls(x.pnl)}`}>{x.pnl < 0 ? "-" : "+"}${Math.abs(x.pnl).toFixed(2)}</span>
            <span className="m">{dts(x.o?.exec_ts || x.ts)} · {pxs(x.entry)} → {pxs(x.exit)}</span><span className={`pp ${cls(x.pnl)}`}>{sg(pc)}%</span></div>); })}</div>
          : <p className="fine" style={{ margin: 0 }}>Закрытых сделок пока нет.</p>}
      </section>
      <section className="panel"><div className="ph"><h2>История по дням</h2></div>
        <div className="tablewrap"><table className="daytbl"><thead><tr><th>Дата</th><th className="n">P&amp;L дня</th><th className="n">Итог фазы</th><th className="n">Сделки</th><th className="n">Макс. лот</th><th className="n">Настр.</th><th>План</th><th>ТС</th><th>Светофор</th></tr></thead>
          <tbody>{[...days].reverse().slice(0, 20).map((d: any) => { const j: any = notesById.get(d.day); return (
            <tr key={d.day} style={{ cursor: "default" }}>
              <td className="mono">{fmtD(d.day)}</td>
              <td className={`n ${cls(d.pnl_pct)}`}>{d.trades || Number(d.pnl) ? `${sg(Number(d.pnl_pct))}%` : "—"}</td>
              <td className={`n ${cls(d.total_pct)}`}>{sg(Number(d.total_pct))}%</td>
              <td className="n">{d.trades || "—"}</td>
              <td className="n">{Number(d.max_lot) ? Number(d.max_lot).toFixed(2) : "—"}</td>
              <td className="n">{j?.mood ?? "—"}</td>
              <td>{!j ? (edit && jDays.includes(d.day) ? <Link prefetch={false} href={`/dashboard?jd=${d.day}#journal`} className="fine">заполнить</Link> : <span className="fine">нет отчёта</span>) : <>{j.plan == null ? "—" : j.plan ? "да" : <span className="neg">нет</span>}{late(j) ? <span className="fine" style={{ color: "var(--amber)" }} title={lateNote(j)}> · позже</span> : null}</>}</td>
              <td title={j?.ts_note || undefined}>{!j || !j.ts ? <span className="fine">—</span> : j.ts === "yes" ? "да" : j.ts === "partial" ? <span style={{ color: "var(--amber)" }}>частично</span> : <span className="neg">нет</span>}</td>
              <td>{d.breach ? <Pill level="failed" /> : <Pill level={d.level} />}</td>
            </tr>); })}
            {!days.length && <tr><td colSpan={9} className="fine">Данных пока нет.</td></tr>}</tbody></table></div>
      </section>
    </>
  );
  const journalTab = (
    <div className={edit ? "grid2 jgrid" : undefined}>
      {edit && (
            <section className="panel" id="journal"><div className="ph"><h2>Дневник за {fmtD(jDay)}</h2>{jDay !== today && <span className="fine">задним числом</span>}</div>
              <nav className="jdays" aria-label="День дневника">{jDays.map(d => { const has = notesById.has(d); return (
                <Link prefetch={false} key={d} href={`/dashboard?jd=${d}#journal`} scroll={false} aria-current={d === jDay ? "true" : undefined} title={has ? "Заполнен" : "Не заполнен"}>
                  <i className={has ? "on" : ""} />{d === today ? "Сегодня" : fmtD(d)}</Link>); })}</nav>
              {journalError && <div className="w l-red" style={{ marginBottom: 10 }}>Этот день закрыт: дневник можно заполнить за сегодня и три предыдущих торговых дня.</div>}
              {journalRequired && <div className="w l-red" style={{ marginBottom: 10 }}>Заполните состояние и оба вопроса: план дня и ТС «Матрёшка».</div>}
              <form className="journal" action={saveJournal} key={jDay}>
                <input type="hidden" name="day" value={jDay} />
                <div><div className="fine" style={{ marginBottom: 6 }}>Состояние</div>
                  <div className="moods">{[1, 2, 3, 4, 5].map(v => <span key={v} style={{ flex: 1, display: "flex" }}><input type="radio" name="mood" id={`m${v}`} value={v} required={v === 1} defaultChecked={jt?.mood === v} /><label htmlFor={`m${v}`} style={{ flex: 1 }}>{v}</label></span>)}</div></div>
                <div><div className="fine" style={{ marginBottom: 6 }}>Торговал согласно дневному торговому плану?</div>
                  <div className="seg"><label><input type="radio" name="plan" value="1" required defaultChecked={jt?.plan === true} />Да</label><label><input type="radio" name="plan" value="0" defaultChecked={jt?.plan === false} />Нет</label></div></div>
                <div className="tsq"><div className="fine" style={{ marginBottom: 6 }}>Торговал согласно ТС «Матрёшка»?</div>
                  <div className="seg"><label><input type="radio" name="ts" value="yes" required defaultChecked={jt?.ts === "yes"} />Да</label><label><input type="radio" name="ts" value="partial" defaultChecked={jt?.ts === "partial"} />Частично</label><label><input type="radio" name="ts" value="no" defaultChecked={jt?.ts === "no"} />Нет</label></div>
                  <input className="tsnote" name="ts_note" maxLength={500} placeholder="Что было вне ТС? (коротко)" defaultValue={jt?.ts_note || ""} /></div>
                <textarea name="note" id="note" placeholder="Что сработало, что нет (необязательно)" defaultValue={jt?.note || ""} />
                <div style={{ display: "flex", gap: 12, alignItems: "center" }}><button className="btn" type="submit">Сохранить</button>{jt && <span className="saved">{journalSaved ? "Сохранено" : "Заполнен"}{late(jt) ? ` · ${lateNote(jt)}` : ""}</span>}</div>
                <p className="fine" style={{ margin: 0 }}>Заполнить или поправить можно за сегодня и три предыдущих торговых дня. Выходные не считаются.</p>
              </form></section>
      )}
      <section className="panel"><div className="ph"><h2>{self ? "Последние записи" : "Дневник"}</h2></div>
              <div className="events">{journal.slice(0, 8).map((j: any) => <div key={j.day}><span>{fmtD(j.day)} · настр. {j.mood ?? "—"} · {j.plan == null ? "—" : j.plan ? "по плану" : <span className="neg">не по плану</span>}{j.ts ? <> · {j.ts === "yes" ? "по ТС" : j.ts === "partial" ? <span style={{ color: "var(--amber)" }}>частично по ТС</span> : <span className="neg">не по ТС</span>}</> : null}{j.ts_note ? <><br /><span className="fine">Вне ТС: {j.ts_note}</span></> : null}{late(j) ? <> · <span style={{ color: "var(--amber)" }}>{lateNote(j)}</span></> : null}{j.note ? <><br /><span className="fine">{j.note}</span></> : null}</span></div>)}
                {!journal.length && <p className="fine">Записей пока нет.</p>}</div></section>
    </div>
  );
  return (
    <>
      <div className="head">
        <div><div className="titlerow"><h1>{profile?.name}</h1><Pill level={level} /><PhaseTag phase={acc.phase} status={acc.status} /></div>
          <p className="sub">Счёт #{acc.trader_login || acc.ctid_trader_account_id} · {acc.broker_name || "cTrader"} · баланс {usd(acc.balance)} · старт фазы {usd(acc.initial_balance)}{access !== "full" ? <> · <span style={{ color: failed ? "var(--red)" : "var(--amber)" }}>cTrader: {ACCESS_LABEL[access]}</span></> : !self && acc.access_rights ? " · cTrader: торговля разрешена" : null}{self ? " · эти данные видите только вы и админ" : ` · ${profile?.email}`}</p></div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span className="fine">{acc.last_synced_at ? `Обновлено ${new Date(acc.last_synced_at).toLocaleString("ru-RU", { timeZone: vtz, hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}` : "Ещё не синхронизирован"}</span>
          {edit && <Link prefetch={false} className="btn ghost" href="/connect" title="Подключение cTrader и выбор счёта"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ verticalAlign: "-2px", marginRight: 6 }} aria-hidden="true"><path d="M9 7H7a5 5 0 0 0 0 10h2M15 7h2a5 5 0 0 1 0 10h-2M8 12h8" /></svg>Подключение<i className="okdot" /></Link>}
          {edit && <SyncButton action={syncMe as any} />}
        </div>
      </div>
      {leftNote}
      {acc.sync_error && <div className="w l-yellow notice">Последняя синхронизация не удалась: {acc.sync_error}</div>}
      {warns.length > 0 && <div className="warn">{warns.map((w, i) => <div key={i} className={`w l-${w.lv}`}>{w.t}</div>)}</div>}

      <CabinetTabs initial={journalDay || journalSaved || journalError || journalRequired ? "journal" : "dashboard"} force={!!(journalDay || journalSaved || journalError || journalRequired)} tabs={[
        { id: "dashboard", label: "Дашборд", node: dashboard },
        { id: "deals", label: "Сделки", count: closedCount, node: <DealsHistory deals={b.deals} login={acc.trader_login || acc.ctid_trader_account_id} initial={init} accountId={acc.id} tz={vtz} dayTz={R.tz} /> },
        { id: "analytics", label: "Аналитика", node: <Analytics deals={b.deals as any} initial={init} tz={vtz} meta={(b as any).meta} /> },
        { id: "journal", label: "Дневник", dot: needJournal, dotTitle: "Сегодня ещё не заполнен", node: journalTab },
        { id: "fxday", label: <>Торговый день<FxTabDot /></>, node: <FxDay tz={vtz} /> },
      ]} />
    </>
  );
}
