"use client";
import { useState } from "react";

/** «Скачать Excel»: вся история счёта или выбранные даты. Файл собирает сервер. */
export default function ExportDeals({ accountId }: { accountId: number }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"all" | "30" | "dates">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const day = (d: Date) => d.toLocaleDateString("en-CA");
  const href = () => {
    const q = new URLSearchParams({ acc: String(accountId) });
    if (mode === "30") { q.set("from", day(new Date(Date.now() - 29 * 864e5))); q.set("to", day(new Date())); }
    if (mode === "dates") { if (from) q.set("from", from); if (to) q.set("to", to); }
    return `/api/export/deals?${q}`;
  };
  return (
    <div className="xport">
      <button type="button" className="btn ghost" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11" /><path d="m7 10 5 5 5-5" /><path d="M5 20h14" /></svg>
        Скачать Excel
      </button>
      {open && (
        <div className="xpop" role="dialog" aria-label="Выгрузка сделок">
          <div className="xseg" role="group" aria-label="Период">
            {([["all", "Вся история"], ["30", "30 дней"], ["dates", "Даты"]] as const).map(([v, l]) => (
              <button key={v} type="button" aria-pressed={mode === v} onClick={() => setMode(v)}>{l}</button>
            ))}
          </div>
          {mode === "dates" && (
            <div className="xdates">
              <label className="field">С<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
              <label className="field">По<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
            </div>
          )}
          <a className="btn" href={href()} onClick={() => setOpen(false)}>Скачать .xlsx</a>
          <p className="fine">Два листа: «Сделки» (каждое закрытие) и «По позициям». Новые сверху.</p>
        </div>
      )}
    </div>
  );
}
