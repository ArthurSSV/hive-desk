"use client";
import ExportDeals from "./ExportDeals";
import { useEffect, useMemo, useRef, useState } from "react";
import TradeChart, { type Bars } from "./TradeChart";
import { barsInWindow } from "@/lib/equity";
import { dayKey } from "@/lib/engine";

const TFS = ["M1", "M5", "M15", "H1"];

type D = { deal_id: number; position_id: number | null; symbol: string | null; side: string | null; lots: number | null; price: number | null; entry_price: number | null; exec_ts: string; is_close: boolean; net_profit: number };

const PAGE = 10;
const dtIn = (tz: string) => (iso: string) => new Date(iso).toLocaleString("ru-RU", { timeZone: tz, day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
const px = (v: number | null) => (v == null ? "—" : Number(v).toLocaleString("en-US", { maximumFractionDigits: 5 }));

/** История сделок: одна строка на закрытую позицию (или её часть). */
export default function DealsHistory({ deals, login, initial, accountId, tz, dayTz = "UTC" }: { deals: D[]; login: number; initial: number; accountId: number; tz: string; dayTz?: string }) {
  const dt = dtIn(tz);
  const [page, setPage] = useState(0), [q, setQ] = useState("");
  // Фильтр по торговому дню: приходит из календаря «Прибыль по дням»
  const [day, setDay] = useState<string | null>(null);
  useEffect(() => { const on = (e: Event) => { setDay((e as CustomEvent).detail || null); setPage(0); setHover(null); }; addEventListener("cab:day", on); return () => removeEventListener("cab:day", on); }, []);
  const [hover, setHover] = useState<{ key: number; pos: number; top: number; left: number; pinned: boolean; tf: string } | null>(null);
  // Ключ кэша: позиция и таймфрейм ("" — сохранённые при синхронизации свечи)
  const [cache, setCache] = useState<Record<string, Bars | "loading" | "none" | { err: string }>>({});
  function load(pos: number, tf: string) {
    const k = `${pos}:${tf}`;
    if (cache[k]) return;
    setCache(c => ({ ...c, [k]: "loading" }));
    fetch(`/api/bars?acc=${accountId}&pos=${pos}${tf ? `&tf=${tf}` : ""}`)
      .then(async r => { const j = await r.json().catch(() => null); setCache(c => ({ ...c, [k]: r.ok && j?.bars ? j : tf ? { err: j?.error || "Не удалось загрузить свечи" } : "none" })); })
      .catch(() => setCache(c => ({ ...c, [k]: tf ? { err: "Нет связи с сервером" } : "none" })));
  }
  const hideT = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && setHover(null); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, []);
  function show(e: React.MouseEvent<HTMLTableRowElement>, key: number, pos: number | null, pinned: boolean) {
    if (pos == null) return;
    clearTimeout(hideT.current);
    const r = e.currentTarget.getBoundingClientRect(), w = Math.min(660, innerWidth - 32), n = pos != null ? parts.total.get(pos)?.n ?? 0 : 0, h = 370 + (n ? 44 + (n + 1) * 21 : 0);
    const left = Math.max(16, Math.min(e.clientX - w / 2, innerWidth - w - 16));
    const top = r.bottom + h + 8 < innerHeight ? r.bottom + 6 : Math.max(8, r.top - h - 6);
    setHover(cur => (pinned && cur?.pinned && cur.key === key ? null : cur?.key === key ? { ...cur, pinned: pinned || cur.pinned } : { key, pos, top, left, pinned, tf: "" }));
    load(pos, "");
  }
  const leave = () => { hideT.current = setTimeout(() => setHover(h => (h?.pinned ? h : null)), 120); };
  const rows = useMemo(() => {
    const opens = new Map<number, D>();
    for (const d of deals) if (!d.is_close && d.position_id != null) { const o = opens.get(d.position_id); if (!o || o.exec_ts > d.exec_ts) opens.set(d.position_id, d); }
    return deals.filter(d => d.is_close).map(d => {
      const o = d.position_id != null ? opens.get(d.position_id) : undefined;
      const side = o?.side || (d.side === "buy" ? "sell" : "buy"); // закрывающая сделка идёт в обратную сторону
      return { d, o, side, pct: initial ? (Number(d.net_profit) / initial) * 100 : 0 };
    }).filter(r => !day || dayKey(new Date(r.d.exec_ts), dayTz) === day)
      .filter(r => !q || String(r.d.position_id).includes(q) || String(r.d.deal_id).includes(q) || (r.d.symbol || "").toLowerCase().includes(q.toLowerCase()));
  }, [deals, initial, q, day, dayTz]);
  const daySum = day ? rows.reduce((a, r) => a + Number(r.d.net_profit), 0) : 0;
  // Позиция, закрытая частями: метка каждой части по порядку закрытия (TP1, TP2…; убыточная часть — SL) и итог по позиции
  const parts = useMemo(() => {
    const by = new Map<number, D[]>();
    for (const d of deals) if (d.is_close && d.position_id != null) { if (!by.has(d.position_id)) by.set(d.position_id, []); by.get(d.position_id)!.push(d); }
    const label = new Map<number, { t: string; sl: boolean }>(), total = new Map<number, { n: number; lots: number; pnl: number; list: D[] }>();
    for (const [pos, list] of by) {
      if (list.length < 2) continue;
      list.sort((a, b) => a.exec_ts.localeCompare(b.exec_ts));
      let tp = 0;
      for (const d of list) label.set(d.deal_id, Number(d.net_profit) < 0 ? { t: "SL", sl: true } : { t: `TP${++tp}`, sl: false });
      total.set(pos, { n: list.length, lots: list.reduce((a, d) => a + Number(d.lots || 0), 0), pnl: list.reduce((a, d) => a + Number(d.net_profit), 0), list });
    }
    return { label, total };
  }, [deals]);
  const hot = hover ? parts.total.get(hover.pos) : undefined;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const view = rows.slice(page * PAGE, page * PAGE + PAGE);
  // Чередование тона блоками: все части одной позиции — одного тона, соседняя позиция — другого
  const alt: boolean[] = []; { let blk = -1, prev: number | null | undefined; for (const r of view) { if (r.d.position_id !== prev || prev == null) { blk++; prev = r.d.position_id; } alt.push(blk % 2 === 1); } }

  return (
    <section className="panel">
      <div className="ph"><h2>История сделок</h2>
        <div className="tools"><ExportDeals accountId={accountId} /><input id="dq" type="search" placeholder="Позиция, сделка или символ" value={q} onChange={e => { setQ(e.target.value); setPage(0); }} aria-label="Поиск сделки" /></div></div>
      {day && (
        <div className="dayfilter">Сделки за <b className="mono">{day.slice(8)}.{day.slice(5, 7)}</b> · {rows.length} сд. · итог дня <b className={`mono ${daySum >= 0 ? "pos" : "neg"}`}>{daySum < 0 ? "-" : "+"}${Math.abs(daySum).toFixed(2)}</b>
          <button type="button" className="linkbtn" onClick={() => { setDay(null); setPage(0); }}>Показать все</button></div>)}
      <div className="tablewrap"><table className="dcards">
        <thead><tr><th>Счёт</th><th>Позиция</th><th>Открыта</th><th>Символ</th><th>Сторона</th><th className="n">Лот</th><th className="n">Цена входа</th><th className="n">Цена выхода</th><th>Закрыта</th><th className="n">Прибыль</th><th className="n">Прибыль %</th></tr></thead>
        <tbody className="blocks">{view.map(({ d, o, side, pct }, i) => (
          <tr key={d.deal_id} className={[parts.label.has(d.deal_id) ? "multi" : "", alt[i] ? "alt" : "", hot && d.position_id === hover!.pos ? "hl" : ""].join(" ").trim() || undefined}
            style={{ cursor: "pointer", background: hover?.key === d.deal_id ? "rgba(232,181,74,.06)" : undefined }}
            onMouseEnter={e => !hover?.pinned && show(e, d.deal_id, d.position_id, false)} onMouseLeave={leave}
            onClick={e => show(e, d.deal_id, d.position_id, true)} title="Наведите или нажмите, чтобы открыть график">
            <td data-l="Счёт" className="mono">{login}</td>
            <td data-l="Позиция" className="mono">{d.position_id ?? "—"}{parts.label.has(d.deal_id) && <span className={`part${parts.label.get(d.deal_id)!.sl ? " sl" : ""}`}>{parts.label.get(d.deal_id)!.t}</span>}</td>
            <td data-l="Открыта" className="mono">{o ? dt(o.exec_ts) : "—"}</td>
            <td data-l="Символ"><b>{d.symbol || "—"}</b></td>
            <td data-l="Сторона"><span className={`side ${side}`}>{side === "buy" ? "BUY" : "SELL"}</span></td>
            <td data-l="Лот" className="n">{d.lots != null ? Number(d.lots).toFixed(2) : "—"}</td>
            <td data-l="Вход" className="n">{px(d.entry_price ?? o?.price ?? null)}</td>
            <td data-l="Выход" className="n">{px(d.price)}</td>
            <td data-l="Закрыта" className="mono">{dt(d.exec_ts)}</td>
            <td data-l="Прибыль" className={`n ${Number(d.net_profit) > 0 ? "pos" : Number(d.net_profit) < 0 ? "neg" : ""}`}>{Number(d.net_profit) < 0 ? "-" : ""}${Math.abs(Number(d.net_profit)).toFixed(2)}</td>
            <td data-l="%" className={`n ${pct > 0 ? "pos" : pct < 0 ? "neg" : ""}`}>{pct.toFixed(2)}%</td>
          </tr>))}
          {!view.length && <tr><td colSpan={11} className="fine">{day ? "В этот день сделок нет." : "Закрытых сделок пока нет."}</td></tr>}
        </tbody></table></div>
      {hover && (() => {
        const row = rows.find(x => x.d.deal_id === hover.key); if (!row) return null;
        const { d, o, side } = row;
        const base = cache[`${hover.pos}:`], c = cache[`${hover.pos}:${hover.tf}`];
        const curTf = hover.tf || (base && typeof base === "object" && "bars" in base ? base.period : "");
        const grp = parts.total.get(hover.pos), list = grp ? grp.list : [d];
        const lots = grp ? grp.lots : Number(d.lots || 0), sum = grp ? grp.pnl : Number(d.net_profit);
        const exits = list.map(p => ({ ms: Date.parse(p.exec_ts), price: p.price, label: parts.label.get(p.deal_id)?.t || "Выход", win: Number(p.net_profit) >= 0, hot: p.deal_id === d.deal_id }));
        const openMs = o ? Date.parse(o.exec_ts) : null, closeMs = Math.max(...exits.map(e => e.ms));
        const pick = (tf: string) => { const t = base && typeof base === "object" && "bars" in base && base.period === tf ? "" : tf; setHover(h => (h ? { ...h, tf: t, pinned: true } : h)); load(hover.pos, t); };
        return (
          <div role="dialog" aria-label="График сделки" onMouseEnter={() => clearTimeout(hideT.current)} onMouseLeave={leave}
            style={{ position: "fixed", zIndex: 30, top: hover.top, left: hover.left, width: "min(660px, calc(100vw - 32px))", padding: 14, borderRadius: 12, background: "var(--surface)", border: "1px solid var(--gold-dim)", boxShadow: "0 18px 50px var(--shadow)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><b>{d.symbol}</b><span className={`side ${side}`}>{side === "buy" ? "BUY" : "SELL"}</span><span className="mono fine">{lots ? lots.toFixed(2) : "—"} лот · #{d.position_id}</span>
                <span className="tfs" role="group" aria-label="Таймфрейм">{TFS.map(tf => {
                  const off = openMs == null || barsInWindow(openMs, closeMs, tf) > 3000;
                  return <button key={tf} type="button" disabled={off} aria-pressed={curTf === tf} title={off ? "Слишком много свечей для этой сделки" : undefined} onClick={() => pick(tf)}>{tf}</button>;
                })}</span></div>
              <div style={{ display: "flex", gap: 10, alignItems: "center" }}><b className={`mono ${sum >= 0 ? "pos" : "neg"}`}>{sum < 0 ? "-" : "+"}${Math.abs(sum).toFixed(2)}</b>
                {hover.pinned && <button type="button" className="signout" style={{ margin: 0 }} onClick={() => setHover(null)}>Закрыть</button>}</div>
            </div>
            {grp && <div className="posinfo on" style={{ marginBottom: 8 }}>Позиция закрыта в <b className="mono">{grp.n}</b> {grp.n < 5 ? "части" : "частей"} · общий лот <b className="mono">{grp.lots.toFixed(2)}</b> · итог <b className={`mono ${grp.pnl >= 0 ? "pos" : "neg"}`}>{grp.pnl < 0 ? "-" : "+"}${Math.abs(grp.pnl).toFixed(2)}</b>{initial ? <span className="fine"> ({((grp.pnl / initial) * 100).toFixed(2)}%)</span> : null}</div>}
            {c === "loading" || c === undefined ? <p className="fine" style={{ height: 260, display: "grid", placeItems: "center", margin: 0 }}>Загружаю график…</p>
              : c === "none" ? <p className="fine" style={{ height: 80, display: "grid", placeItems: "center", margin: 0 }}>График появится после следующей синхронизации (до 15 минут).</p>
              : "err" in c ? <p className="fine" style={{ height: 80, display: "grid", placeItems: "center", margin: 0, color: "var(--red)" }}>{c.err}</p>
              : <TradeChart data={c} openMs={openMs} entry={d.entry_price ?? o?.price ?? null} side={side} exits={exits} />}
            {grp ? (
              <div className="legs" role="table" aria-label="Части позиции">
                <div role="row"><b>Вход</b><span>{o ? dt(o.exec_ts) : "—"}</span><span className="mono">{px(d.entry_price ?? o?.price ?? null)}</span><span className="mono">{grp.lots.toFixed(2)} лот</span><span /></div>
                {list.map(p => { const lb = parts.label.get(p.deal_id), w = Number(p.net_profit) >= 0; return (
                  <div role="row" key={p.deal_id} className={p.deal_id === d.deal_id ? "cur" : undefined}><b className={w ? "pos" : "neg"}>{lb?.t}</b><span>{dt(p.exec_ts)}</span><span className="mono">{px(p.price)}</span><span className="mono">{Number(p.lots || 0).toFixed(2)} лот</span>
                    <span className={`mono ${w ? "pos" : "neg"}`}>{w ? "+" : "-"}${Math.abs(Number(p.net_profit)).toFixed(2)}</span></div>); })}
              </div>
            ) : (
              <div className="fine" style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                <span>Вход {o ? dt(o.exec_ts) : "—"} по {px(d.entry_price ?? o?.price ?? null)}</span><span>Выход {dt(d.exec_ts)} по {px(d.price)}</span></div>)}
          </div>);
      })()}
      {rows.length > PAGE && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 12, gap: 8, flexWrap: "wrap" }}>
          <span className="fine">Показано {page * PAGE + 1}–{Math.min(rows.length, page * PAGE + PAGE)} из {rows.length}</span>
          <div style={{ display: "flex", gap: 6 }}>
            <button className="btn ghost" type="button" disabled={page === 0} onClick={() => setPage(p => p - 1)} aria-label="Назад">‹</button>
            <span className="count">{page + 1} / {pages}</span>
            <button className="btn ghost" type="button" disabled={page >= pages - 1} onClick={() => setPage(p => p + 1)} aria-label="Вперёд">›</button>
          </div>
        </div>)}
    </section>
  );
}
