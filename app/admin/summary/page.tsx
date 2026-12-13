import Link from "next/link";
import { requireAdmin } from "@/lib/supabase";
import { summaryBundle, groupInsights, type Period } from "@/lib/data";
import CabinetTabs from "@/components/CabinetTabs";
import Analytics from "@/components/Analytics";
import DisciplineTable, { type DRow } from "@/components/DisciplineTable";
import { viewerTz } from "@/lib/tz";
import { LEVEL_LABEL, PHASE_LABEL } from "@/lib/rules";
import { GroupChart, Pill, cls, fmtD, sg } from "@/components/ui";
import CopyReport from "@/components/CopyReport";
import ShareImage, { type CardData } from "@/components/ShareImage";
import type { TopData } from "@/components/topCard";
import WeekCollage, { type CollageData } from "@/components/WeekCollage";
import PrintPdf from "@/components/PrintPdf";
import ScopePicker from "@/components/ScopePicker";
import RangePicker from "@/components/RangePicker";

export const dynamic = "force-dynamic";

const money = (v: number, signed = false) => (signed ? (v > 0 ? "+" : v < 0 ? "−" : "") : v < 0 ? "−" : "") + "$" + Math.abs(Math.round(v)).toLocaleString("en-US");
const TABS: [Period, string][] = [["day", "День"], ["week", "Неделя"], ["month", "Месяц"], ["all", "Всё время"]];
const FOR: Record<Period, string> = { day: "за день", week: "за неделю", month: "за месяц", all: "за всё время", range: "за период" };

export default async function Summary({ searchParams }: { searchParams: { day?: string; period?: string; scope?: string; u?: string | string[]; from?: string; to?: string; hist?: string } }) {
  const { sb } = await requireAdmin();
  const u = searchParams.u == null ? [] : Array.isArray(searchParams.u) ? searchParams.u : [searchParams.u];
  const S = await summaryBundle(sb, { day: searchParams.day, period: searchParams.period, scope: searchParams.scope, pick: u, from: searchParams.from, to: searchParams.to });
  if (S.empty) return (
    <div className="head"><div><h1>Сводка группы</h1><p className="sub">Сводка появится, когда хотя бы один трейдер подключит счёт и укажет начальный баланс.</p></div></div>
  );
  const scopeQ = `&scope=${S.scope.key}${S.scope.key === "pick" ? S.pick.map(i => `&u=${i}`).join("") : ""}`;
  const scopeOpts = [{ key: "all", label: "Вся группа" }, ...S.teams.map(t => ({ key: "team-" + t.id, label: t.name })), ...(S.teams.length && S.picker.some(p => !p.team) ? [{ key: "none", label: "Без команды" }] : [])];
  const picker = <ScopePicker options={scopeOpts} current={S.scope.key} people={S.picker} teams={S.teams} pick={S.pick} base={S.period === "range" ? `/admin/summary?period=range&from=${S.from}&to=${S.to}` : `/admin/summary?period=${S.period}&day=${S.anchor}`} />;
  const isAll = S.scope.key === "all";
  if (!S.count) return (
    <>
      <div className="head"><div><h1>Сводка · {S.scope.name}</h1><p className="sub">В этой выборке нет трейдеров с подключённым счётом и начальным балансом.</p></div></div>
      <div className="noprint">{picker}</div>
    </>
  );
  const P = S.period, sum = S.sum, day = P === "day";
  const href = (p: Period, d = S.anchor) => `/admin/summary?period=${p}&day=${d}${scopeQ}`;
  // По людям: у трейдера со старым и новым счётом — общий итог, зона по текущему счёту
  type Pp = { name: string; pnl: number | null; pct: number | null; main: { zone: string } };
  const ppl = (((S as any).people || []) as Pp[]).filter(x => x.pct != null).sort((a, b) => b.pct! - a.pct!);
  const bp = ppl.find(x => x.pnl! > 0), wp = [...ppl].reverse().find(x => x.pnl! < 0);
  const best = bp ? { name: bp.name, pnlPct: bp.pct } : undefined;
  const worst = wp ? { name: wp.name, pnlPct: wp.pct } : undefined;
  const attention = (((S as any).people || []) as Pp[]).filter(x => !(x as any).left && (x.main.zone === "red" || x.main.zone === "yellow")).map(x => ({ name: x.name, zone: x.main.zone as keyof typeof LEVEL_LABEL }));
  const titleFor = day ? `за ${S.label.short}` : P === "all" ? "за всё время" : P === "range" ? `за ${S.label.short}` : `${FOR[P]} ${S.label.short}`;
  const rangeQ = `/admin/summary?x=1${scopeQ}`;
  const year = S.end.slice(0, 4);

  const report = [
    `📊 Матрёшка — Челлендж${isAll ? "" : ` · ${S.scope.name}`} · сводка ${titleFor}`,
    `Счетов: ${S.count} · капитал ${money(S.capital)}`,
    `${day ? "День" : "Период"}: ${money(sum.pnl, true)} (${sg(sum.pct)}%) · в плюсе ${sum.plus}, в минусе ${sum.minus}, без сделок ${sum.flat}`,
    !day ? `Торговых дней: ${sum.tradingDays} · сделок: ${sum.trades}` : `Сделок: ${sum.trades}`,
    sum.bestDay && sum.worstDay ? `Лучший день группы: ${fmtD(sum.bestDay.day)} ${money(sum.bestDay.pnl, true)} · худший: ${fmtD(sum.worstDay.day)} ${money(sum.worstDay.pnl, true)}` : null,
    `Итог группы: ${money(sum.cum, true)} (${sg(sum.cumPct)}%)`,
    `Зоны: 🟢 ${S.zones.green} · ⚪ ${S.zones.work} · 🟡 ${S.zones.yellow} · 🔴 ${S.zones.red}${S.zones.failed ? ` · ⛔ ${S.zones.failed}` : ""}`,
    `Фаза 1: ${S.phases.p1} · Фаза 2: ${S.phases.p2} · Funded: ${S.phases.funded} · Failed: ${S.phases.failed}`,
    best ? `Лучший результат: ${best.name} ${sg(best.pnlPct!)}%` : null,
    worst ? `Слабее всех: ${worst.name} ${sg(worst.pnlPct!)}%` : null,
    `Требуют внимания: ${attention.length ? attention.map(t => `${t.name} (${LEVEL_LABEL[t.zone]})`).join(", ") : "нет"}`,
  ].filter(Boolean).join("\n");

  // Кривая на картинке: для недели, месяца и своего периода — результат внутри периода, от нуля в его начале
  const periodCurve = (() => {
    if (P === "all" || day) return S.chart.map(d => ({ day: fmtD(d.day), v: d.cumPct }));
    const i = S.chart.findIndex(d => d.day >= S.start), inside = S.chart.filter(d => d.day >= S.start && d.day <= S.end);
    if (i < 0 || inside.length < 1) return S.chart.map(d => ({ day: fmtD(d.day), v: d.cumPct }));
    const prev = i > 0 ? S.chart[i - 1] : null, base = prev?.cumPct ?? 0;
    return [{ day: "старт", v: 0 }, ...inside.map(d => ({ day: fmtD(d.day), v: d.cumPct - base }))];
  })();
  const card: CardData = {
    file: `matryoshka-svodka-${isAll ? "" : S.scope.key + "-"}${P}-${S.key}`,
    caption: (isAll ? "" : S.scope.short + " · ") + (day ? (isAll ? "Сводка группы" : "сводка") : P === "all" ? "за всё время" : P === "week" ? "за неделю" : P === "range" ? "за период" : "за месяц"),
    // Крупно — результат выбранного периода; итог с начала челленджа — строкой ниже
    heroLabel: P === "all" ? (isAll ? "Итог группы" : S.scope.key.startsWith("team-") ? "Итог команды" : "Итог выборки") : day ? "Итог дня" : P === "week" ? "Итог недели" : P === "month" ? "Итог месяца" : "Итог периода",
    date: day ? `${fmtD(S.end)}.${year}` : P === "month" ? S.label.short : `${fmtD(S.start)}–${fmtD(S.end)}.${year}`,
    heroPct: P === "all" ? sum.cumPct : sum.pct, heroUsd: P === "all" ? sum.cum : sum.pnl, capital: S.capital,
    heroNote: P === "all" ? undefined : `с начала челленджа ${sg(sum.cumPct)}% · ${money(sum.cum, true)}`,
    curve: periodCurve,
    tiles: [
      P === "all"
        ? { k: "Торговых дней", v: String(sum.tradingDays), f: `сделок ${sum.trades}` }
        : { k: "С начала", v: money(sum.cum, true), f: `${sg(sum.cumPct)}% к капиталу`, tone: sum.cum > 0 ? "pos" : sum.cum < 0 ? "neg" : "" },
      { k: "Плюс / минус", v: "", f: `без сделок ${sum.flat}`, parts: [{ t: String(sum.plus), tone: "pos" }, { t: " / ", tone: "" }, { t: String(sum.minus), tone: "neg" }] },
      P === "all" ? { k: "Капитал", v: money(S.capital), f: `баланс ${money(S.balance)}` } : { k: "Сделок", v: String(sum.trades), f: day ? "за день" : `${sum.tradingDays} торг. дн.` },
      { k: "Счетов", v: String(S.count), f: `Фаза 1 · ${S.phases.p1}` },
    ],
    zones: S.zones as CardData["zones"],
    best: best ? `${best.name} ${sg(best.pnlPct!)}%` : null,
    phases: { p2: S.phases.p2, funded: S.phases.funded, failed: S.phases.failed },
  };

  // Картинка «Топ-5»: первая колонка из PDF (топ дня / недели / месяца / периода)
  const t0 = (S as any).tops?.[0] as { title: string; rows: TopData["rows"] } | undefined;
  const traded = sum.plus + sum.minus;
  const top: TopData | null = t0 ? {
    file: `matryoshka-top5-${isAll ? "" : S.scope.key + "-"}${P}-${S.key}`,
    caption: (isAll ? "" : S.scope.short + " · ") + t0.title, date: card.date,
    lead: day ? "ЛИДЕР ДНЯ" : P === "week" ? "ЛИДЕР НЕДЕЛИ" : P === "month" ? "ЛИДЕР МЕСЯЦА" : "ЛИДЕР ПЕРИОДА",
    rows: t0.rows,
    footLeft: S.groupStart ? `Челлендж группы с ${fmtD(S.groupStart)}` : "Матрёшка — Челлендж",
    footRight: `в плюсе ${sum.plus} из ${traded} ${traded % 10 === 1 && traded % 100 !== 11 ? "трейдера" : "трейдеров"}`,
  } : null;

  // Коллаж: неделя или свой период до 7 торговых дней
  const wkDays = P === "week" || (P === "range" && sum.tradingDays <= 7) ? [...S.table].reverse().filter(r => r.day >= S.start && r.day <= S.end) : [];
  const DOW = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
  const bestBy = ((S as any).bestByDay || {}) as Record<string, { name: string; pct: number }>;
  const collage: CollageData | null = wkDays.length >= 2 ? {
    file: `matryoshka-kollazh-${isAll ? "" : S.scope.key + "-"}${S.key}`,
    date: `${fmtD(S.start)}–${fmtD(S.end)}.${year}`, caption: (isAll ? "" : S.scope.short + " · ") + (P === "week" ? "за неделю" : "за период"),
    heroLabel: P === "week" ? "Итог недели" : "Итог периода",
    pnl: sum.pnl, pct: sum.pct, cum: sum.cum, cumPct: sum.cumPct, capital: S.capital,
    days: wkDays.map(r => ({ dow: DOW[new Date(r.day + "T12:00:00Z").getUTCDay()], date: fmtD(r.day), pnl: r.pnl, pct: r.pct, plus: r.plus, minus: r.minus, trades: r.trades, best: bestBy[r.day]?.name ?? null, bestPct: bestBy[r.day]?.pct ?? null, failed: (((S as any).failedByDay || {})[r.day] || []).length })),
    trades: sum.trades, plus: sum.plus, minus: sum.minus, tradingDays: sum.tradingDays, accounts: S.count, failed: S.phases.failed, failedIn: (S as any).failedIn || 0,
    zones: { green: S.zones.green, work: S.zones.work, yellow: S.zones.yellow, red: S.zones.red }, best: best ? `${best.name} ${sg(best.pnlPct!)}%` : null,
  } : null;
  const noDays = (S as any).noDays === true;
  // График: для недели, месяца и своего периода — только выбранный период, от нуля в его начале; «с начала» — по кнопке
  const canTrim = P === "week" || P === "month" || P === "range", hist = !canTrim || searchParams.hist === "1";
  const chartRows = (() => {
    if (hist) return S.chart;
    const i = S.chart.findIndex(d => d.day >= S.start), base = i > 0 ? S.chart[i - 1].cumPct : 0;
    const inside = S.chart.filter(d => d.day >= S.start && d.day <= S.end).map(d => ({ ...d, cumPct: d.cumPct - base }));
    return inside.length ? inside : S.chart;
  })();
  const histHref = (() => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(searchParams)) if (k !== "hist" && v != null) (Array.isArray(v) ? v : [v]).forEach(x => q.append(k, x));
    if (!hist) q.set("hist", "1");
    return `/admin/summary?${q.toString()}`;
  })();
  const OV = (<>
      {noDays ? <section className="panel"><p className="fine" style={{ margin: 0 }}>В периоде {fmtD(S.start)}–{fmtD(S.end)} нет торговых дней. Выберите другие даты.</p></section> : <>
      <section className="strip" aria-label="Итоги">
        <div><div className="k">Капитал в работе</div><div className="v">{money(S.capital)}</div><div className="fine">{S.count} счетов · баланс {money(S.balance)}</div></div>
        <div><div className="k">Итог группы</div><div className={`v ${cls(sum.cum)}`}>{money(sum.cum, true)}</div><div className={`fine ${cls(sum.cumPct)}`}>{sg(sum.cumPct)}% от капитала{!day ? ` на ${fmtD(S.end)}` : ""}</div></div>
        <div><div className="k">{day ? "За день" : `Результат ${FOR[P]}`}</div><div className={`v ${cls(sum.pnl)}`}>{money(sum.pnl, true)}</div><div className={`fine ${cls(sum.pct)}`}>{sg(sum.pct)}%</div></div>
        <div><div className="k">Плюс / минус</div><div className="v"><span className="pos">{sum.plus}</span> / <span className="neg">{sum.minus}</span></div><div className="fine">трейдеров {FOR[P]} · без сделок {sum.flat}</div></div>
        <div><div className="k">Сделок</div><div className="v">{sum.trades}</div><div className="fine">{day ? "за день" : `${sum.tradingDays} торг. дн. · ${(sum.trades / Math.max(1, sum.tradingDays)).toFixed(1)} в день`}</div></div>
        <div><div className="k">Зоны</div><div className="v" style={{ fontSize: 20 }}><span className="pos">{S.zones.green}</span> · <span style={{ color: "var(--gold2)" }}>{S.zones.work}</span> · <span style={{ color: "var(--amber)" }}>{S.zones.yellow}</span> · <span className="neg">{S.zones.red}</span>{S.zones.failed ? <> · <span className="pill l-failed" style={{ fontSize: 16, padding: "0 7px", verticalAlign: "2px" }}>{S.zones.failed}</span></> : null}</div><div className="fine">цель · работа · предупр. · буксир{S.zones.failed ? " · failed" : ""}</div></div>
      </section>

      {sum.bestDay && sum.worstDay && (
        <div className="warn" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))" }}>
          <div className="w l-green">Лучший день группы: {fmtD(sum.bestDay.day)} · {money(sum.bestDay.pnl, true)} ({sg(sum.bestDay.pct)}%)</div>
          <div className={`w ${sum.worstDay.pnl < 0 ? "l-red" : "l-work"}`}>Худший день группы: {fmtD(sum.worstDay.day)} · {money(sum.worstDay.pnl, true)} ({sg(sum.worstDay.pct)}%)</div>
        </div>)}

      {isAll && S.compare.length > 0 && (
        <section className="panel">
          <div className="ph"><h2>Сравнение команд</h2><span className="fine">{FOR[P]} · % от капитала команды · нажмите на команду, чтобы открыть её сводку</span></div>
          <div className="tablewrap"><table>
            <thead><tr><th>Команда</th><th>Куратор</th><th className="n">Трейдеров</th><th className="n">Капитал</th><th className="n">{day ? "За день" : "За период"}</th><th className="n">%</th><th className="n">Итог команды</th><th className="n">+ / −</th><th>Зоны</th></tr></thead>
            <tbody>{S.compare.map((c, i) => (
              <tr key={c.key} style={{ cursor: "default" }}>
                <td><Link prefetch={false} href={`/admin/summary?period=${P}&day=${S.anchor}&scope=${c.key}`} style={{ color: "var(--fg)", fontWeight: 800, textDecoration: "none" }}>{i === 0 && c.pct > 0 ? "🏆 " : ""}{c.name}</Link></td>
                <td><span className="fine">{c.curator || "—"}</span></td>
                <td className="n">{c.count}</td>
                <td className="n">{money(c.capital)}</td>
                <td className={`n ${cls(c.pnl)}`}>{money(c.pnl, true)}</td>
                <td className={`n ${cls(c.pct)}`}><b>{sg(c.pct)}%</b><span className="mini"><i style={{ width: `${Math.min(100, Math.abs(c.pct) / Math.max(0.01, ...S.compare.map(x => Math.abs(x.pct))) * 100)}%`, background: c.pct >= 0 ? "var(--green)" : "var(--red)" }} /></span></td>
                <td className={`n ${cls(c.cumPct)}`}>{sg(c.cumPct)}%</td>
                <td className="n"><span className="pos">{c.plus}</span> / <span className="neg">{c.minus}</span></td>
                <td className="mono"><span className="pos">{c.zones.green}</span> · <span style={{ color: "var(--gold2)" }}>{c.zones.work}</span> · <span style={{ color: "var(--amber)" }}>{c.zones.yellow}</span> · <span className="neg">{c.zones.red}</span>{c.zones.failed ? <> · <span className="pill l-failed" style={{ padding: "0 6px" }}>{c.zones.failed}</span></> : null}</td>
              </tr>))}</tbody>
          </table></div>
        </section>)}

      <section className="panel">
        <div className="ph"><h2>Как мы двигаемся вместе</h2>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <span className="fine">{hist ? `линия — накопленный результат с начала, % от общего капитала · столбцы — итог дня, $${P !== "all" ? " · выбранный период подсвечен" : ""}` : `линия — результат ${FOR[P]} с нуля, % от общего капитала · столбцы — итог дня, $`}</span>
            {canTrim && <Link prefetch={false} className="linkbtn noprint" href={histHref} scroll={false}>{hist ? "Только период" : "Показать с начала"}</Link>}
          </div></div>
        <GroupChart rows={chartRows} from={!hist || P === "all" ? null : S.start} to={!hist || P === "all" ? null : S.end} />
      </section>

      {/* «Топ-5» — только в PDF, на первом листе под графиком */}
      {(S as any).tops?.length > 0 && (
        <section className="tops printblock" aria-hidden="true">
          {((S as any).tops as { title: string; sub: string; rows: { name: string; team: string | null; pct: number; pnl: number; trades: number; day?: string }[]; byDay?: boolean }[]).map(b => (
            <div className="topbox" key={b.title}>
              <h3>🏆 {b.title}{b.sub && <small>{b.sub}</small>}</h3>
              {!b.rows.length ? <p className="fine">Никто не закрыл период в плюсе.</p> : b.rows.map((r, i) => (
                <div className="toprow" key={i}>
                  <span className={`pl p${i + 1}`}>{b.byDay ? ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"][new Date(r.day + "T12:00:00Z").getUTCDay()] : i + 1}</span>
                  <span className="nm"><b>{r.name}</b><span>{b.byDay ? `${r.day!.slice(8, 10)}.${r.day!.slice(5, 7)}` : [r.team, `${r.trades} ${r.trades % 10 === 1 && r.trades % 100 !== 11 ? "сделка" : [2, 3, 4].includes(r.trades % 10) && ![12, 13, 14].includes(r.trades % 100) ? "сделки" : "сделок"}`].filter(Boolean).join(" · ")}</span></span>
                  <span className="res pos mono">+{r.pct.toFixed(2)}%{!b.byDay && <span>+${Math.round(r.pnl).toLocaleString("en-US")}</span>}</span>
                </div>))}
            </div>))}
        </section>)}

      <div className="grid2">
        <section className="panel pg" style={{ order: 2 }}>
          <div className="printmini"><span className="brand">Матрёшка — Челлендж</span><span>{isAll ? "Сводка группы" : `Сводка · ${S.scope.name}`} · {titleFor}</span></div>
          <div className="ph"><h2>По дням</h2>{P === "all" && <span className="fine">{S.table.length} дн.</span>}</div>
          <div className="tablewrap daysbox" style={{ maxHeight: 560, overflowY: "auto" }}><table style={{ minWidth: 0 }}>
            <thead><tr><th>Дата</th><th className="n">Итог дня</th><th className="n">Группа</th><th className="n">+ / −</th><th className="n printonly">Сделок</th><th className="printonly">Лучший</th></tr></thead>
            <tbody>{S.table.map(r => (
              <tr key={r.day} className={(S as any).failedByDay?.[r.day] ? "dead" : undefined} style={{ cursor: "default", background: day && r.day === S.end ? "rgba(232,181,74,.06)" : undefined }}>
                <td className="mono"><Link prefetch={false} href={href("day", r.day)} style={{ color: "inherit", textDecoration: "none" }}>{fmtD(r.day)}</Link>{(S as any).failedByDay?.[r.day] && <span className="fine neg"> ✕ {(S as any).failedByDay[r.day].join(", ")}</span>}</td>
                <td className={`n ${cls(r.pnl)}`}>{money(r.pnl, true)}</td>
                <td className={`n ${cls(r.cumPct)}`}>{sg(r.cumPct)}%</td>
                <td className="n"><span className="pos">{r.plus}</span> / <span className="neg">{r.minus}</span></td>
                <td className="n printonly">{r.trades}</td>
                <td className="printonly">{(S as any).bestByDay?.[r.day] ? `${(S as any).bestByDay[r.day].name} +${(S as any).bestByDay[r.day].pct.toFixed(2)}%` : "—"}</td>
              </tr>))}</tbody>
          </table></div>
        </section>
        <section className="panel pg" style={{ order: 1 }}>
          <div className="printmini"><span className="brand">Матрёшка — Челлендж</span><span>{isAll ? "Сводка группы" : `Сводка · ${S.scope.name}`} · {titleFor}</span></div>
          <div className="ph"><h2>Трейдеры {day ? `за ${S.label.short}` : FOR[P]}</h2><span className="fine">по результату {FOR[P]}</span></div>
          <div className="tablewrap"><table className="daytbl">
            <thead><tr><th>Трейдер</th><th>Этап</th><th className="n">Итог</th><th className="n">%</th>{!day && <th className="n">Дни + / −</th>}<th className="n">Итог фазы</th><th className="n">Сделки</th><th>Зона</th></tr></thead>
            <tbody>{S.traders.map(t => (
              <tr key={t.key} className={t.failed ? "dead" : undefined} style={{ cursor: "default" }}>
                <td><Link prefetch={false} href={`/admin/trader/${t.id}`} style={{ color: "var(--fg)", fontWeight: 700, textDecoration: "none" }}>{t.name}</Link></td>
                <td><span className="fine">{t.failed ? "Дохлик" : PHASE_LABEL[t.phase]}</span></td>
                <td className={`n ${cls(t.pnl ?? 0)}`}>{t.pnl == null ? "—" : money(t.pnl, true)}</td>
                <td className={`n ${cls(t.pnlPct ?? 0)}`}>{t.pnlPct == null ? "—" : `${sg(t.pnlPct)}%`}</td>
                {!day && <td className="n"><span className="pos">{t.plusDays}</span> / <span className="neg">{t.minusDays}</span></td>}
                <td className={`n ${cls(t.total ?? 0)}`}>{t.total == null ? "—" : `${sg(t.total)}%`}</td>
                <td className="n">{t.trades || "—"}</td>
                <td><Pill level={t.zone} /></td>
              </tr>))}</tbody>
          </table></div>
        </section>
      </div>
      </>}
  </>);
  const GI = noDays ? null : await groupInsights(sb, (S as any).accs || [], S.start, S.end, (S as any).allDays || [], S.rules);
  // Риск-радар и «Дисциплина» — только живые счета; архивные остаются в «Воронке»
  // Дисциплина — все, кто был в периоде; риск-радар — только те, кто ещё в челлендже
  const live = (GI?.people || []).filter(x => !x.failed && !x.archived);
  const watch = live.filter(x => !x.left);
  const radar = watch.filter(x => x.ins.why.length).sort((a, b) => Number(b.ins.urgent) - Number(a.ins.urgent) || b.ins.why.filter(w => w.lv === "r").length - a.ins.why.filter(w => w.lv === "r").length || b.ins.why.length - a.ins.why.length);
  const urgentN = radar.filter(x => x.ins.urgent).length;
  const totalOf = new Map(S.traders.map(t => [t.key, t.total]));
  const avg = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const kp = (k: string, v: string, c: string, sub: string) => <div key={k}><div className="k">{k}</div><div className={`v ${c}`}>{v}</div><div className="s">{sub}</div></div>;
  const drows: DRow[] = live.map(x => ({ key: x.key, uid: x.uid, name: x.name, phase: x.phase, n: x.ins.n, score: x.ins.score, risk: x.ins.risk, cv: x.ins.cv, slPct: x.ins.slPct, avgR: x.ins.avgR, lotUpPct: x.ins.lotUpPct, planPct: x.ins.planPct, tsPct: (x.ins as any).tsPct ?? null, journalPct: x.ins.journalPct, res: totalOf.get(x.key) ?? null }));
  const all = GI?.people || [], started = all.length, failedP = all.filter(x => x.failed);
  const reasons: [string, string, number][] = [["max", "Общая просадка", 0], ["daily", "Дневной лимит", 0], ["signal", "Проп отключил торговлю у границы лимита", 0], ["manual", "Отмечено вручную", 0]];
  for (const f of failedP) { const r = reasons.find(x => x[0] === f.reason); if (r) r[2]++; }
  const lifeAvg = avg(failedP.map(f => f.life));
  const fewNote = (n: number) => n < 5 ? <span className="fine"> · мало данных</span> : null;

  const radarTab = (
    <section className="panel"><div className="ph"><h2>Кому нужна помощь</h2><span className="fine">текущее состояние · отсортировано по срочности · нажмите, чтобы открыть карточку</span></div>
      <div className="note" style={{ marginBottom: 12 }}><span>Срочно: <b className="neg">{urgentN}</b></span><span>Внимание: <b style={{ color: "var(--amber)" }}>{radar.length - urgentN}</b></span><span>Всё спокойно: <b className="pos">{watch.length - radar.length}</b></span></div>
      {radar.length ? <div className="rad">{radar.map(x => (
        <Link prefetch={false} key={x.key} href={`/admin/trader/${x.uid}`} className={x.ins.urgent ? "u" : "w"}>
          <span className="lvl">{x.ins.urgent ? "срочно" : "внимание"}</span>
          <div><b>{x.name}</b> <span className="fine">{x.phase === 3 ? "Funded" : `Фаза ${x.phase}`}{totalOf.get(x.key) != null ? <> · результат <span className={cls(totalOf.get(x.key)!)}>{sg(totalOf.get(x.key)!)}%</span></> : null}</span>
            <div className="why">{x.ins.why.map(w => <span key={w.t} className={w.lv}>{w.t}</span>)}</div></div>
          <span className="num">{x.ins.score != null ? `балл ${x.ins.score}` : ""}</span>
        </Link>))}</div> : <p className="fine" style={{ margin: 0 }}>Сейчас никому не нужна срочная помощь.</p>}
      <p className="fine" style={{ margin: "12px 0 0" }}>Срочно — просадка от {S.rules.redDD}%, убыток за день от {S.rules.redDaily}%, 3+ стопа подряд. Внимание — лот после стопа растёт в 40%+ случаев, 2+ сделки без стопа, риск скачет, не торгует 3+ торговых дня, дневник меньше 40% дней. Пороги просадки и дневного убытка — из «Правил».</p>
    </section>);
  const discTab = (
    <>
      <div className="kpis">
        {kp("Средний балл", avg(drows.map(r => r.score)) == null ? "—" : String(Math.round(avg(drows.map(r => r.score))!)), "", "дисциплина выборки")}
        {kp("Риск на сделку", avg(drows.map(r => r.risk)) == null ? "—" : `${avg(drows.map(r => r.risk))!.toFixed(2)}%`, "", "в среднем")}
        {kp("Со стопом", avg(drows.map(r => r.slPct)) == null ? "—" : `${Math.round(avg(drows.map(r => r.slPct))!)}%`, "", "доля сделок")}
        {kp("Лот после стопа ↑", avg(drows.map(r => r.lotUpPct)) == null ? "—" : `${Math.round(avg(drows.map(r => r.lotUpPct))!)}%`, "neg", "как часто увеличивают")}
        {kp("План дня", avg(drows.map(r => r.planPct)) == null ? "—" : `${Math.round(avg(drows.map(r => r.planPct))!)}%`, "", "по дневникам")}
        {kp("По ТС", avg(drows.map(r => r.tsPct)) == null ? "—" : `${Math.round(avg(drows.map(r => r.tsPct))!)}%`, "", "частично = ½")}
        {kp("Дневник", avg(drows.map(r => r.journalPct)) == null ? "—" : `${Math.round(avg(drows.map(r => r.journalPct))!)}%`, "", "торговых дней с записью")}
      </div>
      <section className="panel"><div className="ph"><h2>Дисциплина трейдеров {FOR[P]}</h2><span className="fine">нажмите на заголовок колонки, чтобы отсортировать</span></div>
        <DisciplineTable rows={drows} />
        <p className="fine" style={{ margin: "12px 0 0" }}>Балл 0–100: стоп на каждой сделке 30% · стабильный риск 20% · не увеличивает лот после стопа 20% · по плану 15% · ведёт дневник 15%. Если по какой-то части данных нет, она не штрафует. Результат в балл не входит — так видно, кто проходит за счёт системы, а кто за счёт удачи. «—» — нет данных за период.</p>
      </section>
    </>);
  const anTab = GI && GI.deals.some(d => d.is_close) ? <Analytics group deals={GI.deals as any} initial={GI.capital} tz={viewerTz()} meta={GI.meta as any} /> : <section className="panel"><p className="fine" style={{ margin: 0 }}>За период нет закрытых сделок.</p></section>;
  const funTab = (
    <div className="split">
      <section className="panel"><div className="ph"><h2>Воронка челленджа</h2><span className="fine">{S.scope.name} · текущий этап каждого счёта</span></div>
        <div className="funnel">{([["Стартовали", "все с подключённым счётом", started, "var(--muted)"], ["Сейчас в Фазе 2 и дальше", "прошли Фазу 1", all.filter(x => !x.failed && x.phase >= 2).length, "var(--gold)"], ["Funded", "прошли Фазу 2", all.filter(x => !x.failed && x.phase >= 3).length, "var(--green)"], ["Failed", "выбыли на любом этапе", failedP.length, "var(--red)"]] as [string, string, number, string][]).map(([l, sub, n, c]) => (
          <div key={l} className="st2"><div className="lb">{l}<span>{sub}</span></div><div className="track"><i style={{ width: `${started ? (n / started) * 100 : 0}%`, background: c }}>{n}</i></div><div className="pc">{started ? Math.round((n / started) * 100) : 0}%</div></div>))}</div>
        <p className="fine" style={{ margin: "12px 0 0" }}>Процент — от всех стартовавших. Воронка показывает, где счета сейчас: история переходов между фазами появится, когда трейдеры начнут проходить фазы.</p></section>
      <section className="panel"><div className="ph"><h2>Почему выбывают</h2><span className="fine">{failedP.length} {failedP.length === 1 ? "счёт" : "счетов"}</span></div>
        {failedP.length ? <div className="an" style={{ gridTemplateColumns: "1fr" }}><div>{reasons.filter(r => r[2]).map(([k, l, n]) => (
          <div className="r" key={k}><div className="l"><div><b>{l}</b> <span>· {n} тр.</span></div><em>{Math.round((n / failedP.length) * 100)}%</em></div><div className="b"><i style={{ width: `${(n / failedP.length) * 100}%`, background: k === "manual" ? "var(--amber)" : "var(--red)" }} /></div></div>))}</div></div>
          : <p className="fine" style={{ margin: 0 }}>Пока никто не выбыл.</p>}
        {lifeAvg != null && <div className="note" style={{ marginTop: 14 }}><span>До слива в среднем: <b>{Math.round(lifeAvg)} торг. дн.</b>{fewNote(failedP.length)}</span></div>}
        {failedP.length > 0 && <p className="fine" style={{ margin: "10px 0 0" }}>Кто выбыл: {failedP.map(f => f.name).join(", ")}.</p>}
      </section>
    </div>);
  return (
    <>
      <style>{`@page{@bottom-left{content:"Матрёшка · Сводка";font-size:9px;color:#8a7f66}@bottom-right{content:counter(page) " / " counter(pages);font-size:9px;color:#8a7f66}}`}</style>
      <div className="printhead"><span className="brand">Матрёшка — Челлендж</span><span>{isAll ? "Сводка группы" : `Сводка · ${S.scope.name}`} · {titleFor} · <span id="printstamp" /></span></div>
      <div className="head">
        <div>
          <div className="titlerow"><h1>{isAll ? "Сводка группы" : `Сводка · ${S.scope.name}`}</h1><span className="count">{S.label.short}</span></div>
          <p className="sub" style={{ textTransform: day ? "capitalize" : undefined }}>{S.label.long}{!day ? ` · торговых дней ${sum.tradingDays}` : ""}{S.groupStart ? <span className="fine"> · челлендж группы с {S.groupStart.slice(8, 10)}.{S.groupStart.slice(5, 7)}</span> : null}</p>
          <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap", alignItems: "center" }}>
            <nav className="seg2" aria-label="Период" style={{ marginRight: 4 }}>{TABS.map(([p, l]) => <Link prefetch={false} key={p} href={href(p)} aria-current={p === P ? "page" : undefined}>{l}</Link>)}</nav>
            <RangePicker from={S.from} to={S.to} min={S.first} max={S.last} active={P === "range"} base={rangeQ} />
            {P !== "all" && P !== "range" && <>
              {S.prev ? <Link prefetch={false} className="btn ghost" href={href(P, S.prev)} aria-label="Предыдущий период">‹</Link> : <span className="btn ghost" aria-disabled="true" style={{ opacity: .35 }}>‹</span>}
              {S.next ? <Link prefetch={false} className="btn ghost" href={href(P, S.next)} aria-label="Следующий период">›</Link> : <span className="btn ghost" aria-disabled="true" style={{ opacity: .35 }}>›</span>}
            </>}
          </div>
        </div>
        <div className="headtools" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-start", justifyContent: "flex-end" }}>
          <ShareImage data={card} top={top} />
          {collage && <WeekCollage data={collage} />}
          <PrintPdf />
          <CopyReport text={report} />
        </div>
      </div>

      <div className="noprint">{picker}</div>
      <CabinetTabs storageKey="sum-tab" initial="ov" tabs={[
        { id: "ov", label: "Обзор", node: <>{OV}</> },
        ...(GI ? [
          { id: "radar", label: "Риск-радар", count: urgentN || undefined, countRed: true, node: radarTab },
          { id: "disc", label: "Дисциплина", node: discTab },
          { id: "an", label: "Аналитика", node: anTab },
          { id: "fun", label: "Воронка", node: funTab },
        ] : []),
      ]} />
    </>
  );
}
