// Выгрузка сделок в Excel: лист «Сделки» (каждое закрытие) и «По позициям» (части TP1, TP2… вместе).
// Новые сверху, части одной позиции подряд на одном фоне. Значения считаются формулами, а их результаты
// записаны заранее — файл сразу показывает цифры и в Excel, и в Google Таблицах, и в предпросмотре.
import type ExcelJS from "exceljs";

export type XDeal = { deal_id: number; position_id: number | null; symbol: string | null; side: string; lots: number | null; price: number | null; entry_price: number | null; exec_ts: string; is_close: boolean; net_profit: number };
export type XMeta = { position_id: number; sl: number | null; tp: number | null };
export type XInfo = { name: string; login: string | number; phase: string; initial: number | null; tz: string; tzLabel: string; from: string | null; to: string | null };

const F = "Arial";
const C = { head: "FF1D180E", headTx: "FFF3E3B5", a: "FFFFFFFF", b: "FFF3EEE3", tot: "FFFAF3E0", gold: "FF9A6512", buy: "FF0F7A44", sell: "FFB3261E", mut: "FF6E6450", line: "FFBFAE85", hair: "FFE2D7BC" };
const NF = { money: '$#,##0.00;[Red]-$#,##0.00;"-"', pct: '0.00%;[Red]-0.00%;"-"', dt: "dd.mm.yyyy hh:mm", dur: "[h]:mm", px: "#,##0.00###", lot: "0.00", r: '0.00"R";[Red]-0.00"R";"0R"', move: '0.00###;[Red]-0.00###;0' };

/** Время сделки как «настенное» время пояса трейдера — Excel хранит даты без пояса. */
function local(ms: number, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return new Date(Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second));
}
const serial = (d: Date) => d.getTime() / 86400000 + 25569; // дата Excel — для результатов формул длительности

export async function buildDealsXlsx(deals: XDeal[], meta: XMeta[], info: XInfo): Promise<Buffer> {
  const { default: Excel } = await import("exceljs"); // библиотеку грузим только при выгрузке — меньше памяти сервера
  const wb: ExcelJS.Workbook = new Excel.Workbook();
  wb.creator = "Матрёшка — Челлендж";
  const fromMs = info.from ? Date.parse(info.from + "T00:00:00Z") - 14 * 3600e3 : -Infinity;
  const toMs = info.to ? Date.parse(info.to + "T23:59:59Z") + 14 * 3600e3 : Infinity;
  const inDay = (ms: number) => {
    const d = new Intl.DateTimeFormat("en-CA", { timeZone: info.tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
    return (!info.from || d >= info.from) && (!info.to || d <= info.to) && ms >= fromMs && ms <= toMs;
  };

  // ---- данные: закрытия с временем и стороной входа, метки частей ----
  const opens = new Map<number, XDeal>();
  for (const d of deals) if (!d.is_close && d.position_id != null) { const o = opens.get(d.position_id); if (!o || o.exec_ts > d.exec_ts) opens.set(d.position_id, d); }
  const closes = deals.filter(d => d.is_close && d.position_id != null && inDay(Date.parse(d.exec_ts)));
  const byPos = new Map<number, XDeal[]>();
  for (const d of closes) { const k = d.position_id!; if (!byPos.has(k)) byPos.set(k, []); byPos.get(k)!.push(d); }
  const metaBy = new Map(meta.map(m => [Number(m.position_id), m]));
  type Row = { d: XDeal; pos: number; side: "BUY" | "SELL"; tin: number; tout: number; label: string; part: number; sl: number | null; tp: number | null; entry: number | null };
  const groups: Row[][] = [];
  for (const [pos, list] of byPos) {
    list.sort((a, b) => a.exec_ts.localeCompare(b.exec_ts));
    const o = opens.get(pos);
    const side = (o?.side || (list[0].side === "buy" ? "sell" : "buy")) === "buy" ? "BUY" : "SELL";
    const tin = Date.parse(o?.exec_ts || list[0].exec_ts);
    const m = metaBy.get(pos);
    let tp = 0;
    groups.push(list.map((d, i) => ({ d, pos, side, tin, tout: Date.parse(d.exec_ts), part: i, label: list.length < 2 ? "" : Number(d.net_profit) < 0 ? "SL" : `TP${++tp}`,
      sl: m?.sl ?? null, tp: m?.tp ?? null, entry: d.entry_price ?? o?.price ?? null })));
  }
  groups.sort((a, b) => b[0].tin - a[0].tin || b[0].pos - a[0].pos); // новые позиции сверху
  const rows = groups.flat();

  const head = (ws: ExcelJS.Worksheet, r: number, names: string[]) => {
    const row = ws.getRow(r);
    names.forEach((h, i) => { const c = row.getCell(i + 1); c.value = h; c.font = { name: F, bold: true, size: 10, color: { argb: C.headTx } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: C.head } }; c.alignment = { horizontal: "center", vertical: "middle", wrapText: true }; });
    row.height = 30;
  };
  const title = (ws: ExcelJS.Worksheet, lines: [string, Partial<ExcelJS.Font>][]) => lines.forEach(([t, f], i) => { const c = ws.getCell(i + 1, 1); c.value = t; c.font = { name: F, size: 10, ...f }; });
  const period = info.from || info.to ? `${info.from ? fmtDay(info.from) : "начало"} — ${info.to ? fmtDay(info.to) : "сегодня"}` : "вся история счёта";
  const made = local(Date.now(), info.tz);
  const madeTxt = `${String(made.getUTCDate()).padStart(2, "0")}.${String(made.getUTCMonth() + 1).padStart(2, "0")}.${made.getUTCFullYear()} ${String(made.getUTCHours()).padStart(2, "0")}:${String(made.getUTCMinutes()).padStart(2, "0")}`;
  const start = info.initial && info.initial > 0 ? info.initial : null;

  // ---- лист «Сделки» ----
  const ws = wb.addWorksheet("Сделки", { views: [{ state: "frozen", xSplit: 2, ySplit: 6, showGridLines: false }] });
  title(ws, [
    ["Матрёшка — Челлендж · выгрузка сделок", { size: 14, bold: true }],
    [`Трейдер: ${info.name} · счёт #${info.login} · ${info.phase}${start ? ` · старт фазы $${start.toLocaleString("en-US")}` : ""}`, {}],
    [`Период: ${period} · время — ${info.tzLabel} · выгружено ${madeTxt}`, {}],
    ["Новые сделки сверху; части одной позиции (TP1, TP2…) идут подряд на одном фоне. «Прибыль» — как в cTrader: с комиссией и свопом.", { italic: true, color: { argb: C.mut } }],
  ]);
  const H = ["Счёт", "Позиция", "Метка", "Символ", "Сторона", "Лот", "Вход", "Цена входа", "Выход", "Цена выхода", "Длительность", "Ход цены", "Стоп", "Тейк", "Прибыль, $", "Прибыль, %", "Результат, R"];
  const HR = 6, R0 = HR + 1, R1 = R0 + rows.length - 1;
  head(ws, HR, H);
  const lotsOf = new Map<number, number>();
  for (const r of rows) lotsOf.set(r.pos, (lotsOf.get(r.pos) || 0) + Number(r.d.lots || 0));
  let band = false, prev: number | null = null;
  rows.forEach((r, i) => {
    const n = R0 + i, sign = r.side === "BUY" ? 1 : -1, exit = r.d.price, entry = r.entry;
    if (prev !== null && r.pos !== prev) band = !band;
    prev = r.pos;
    const last = i === rows.length - 1 || rows[i + 1].pos !== r.pos;
    const tin = local(r.tin, info.tz), tout = local(r.tout, info.tz);
    const move = entry != null && exit != null ? (exit - entry) * sign : null;
    const pct = start ? Number(r.d.net_profit) / start : null;
    const lots = Number(r.d.lots || 0), total = lotsOf.get(r.pos) || lots || 1;
    const rr = entry != null && exit != null && r.sl != null && Math.abs(entry - r.sl) > 0 ? Math.round(((exit - entry) * sign / Math.abs(entry - r.sl)) * (lots / total) * 100) / 100 : null;
    const row = ws.getRow(n);
    row.values = [Number(info.login) || info.login, r.pos, r.label, r.d.symbol || "", r.side, lots, tin, entry, tout, exit,
      { formula: `I${n}-G${n}`, result: serial(tout) - serial(tin) } as any,
      move == null ? null : { formula: `IF(OR(H${n}="",J${n}=""),"",(J${n}-H${n})*IF(E${n}="BUY",1,-1))`, result: Math.round(move * 1e5) / 1e5 } as any,
      r.sl, r.tp, Number(r.d.net_profit),
      pct == null ? null : { formula: `O${n}/${start}`, result: pct } as any,
      rr == null ? null : { formula: `IFERROR(ROUND((J${n}-H${n})*IF(E${n}="BUY",1,-1)/ABS(H${n}-M${n})*F${n}/SUMIFS($F$${R0}:$F$${R1},$B$${R0}:$B$${R1},B${n}),2),"")`, result: rr } as any];
    row.eachCell({ includeEmpty: true }, (c, col) => {
      if (col > H.length) return;
      c.font = { name: F, size: 10 };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: band ? C.b : C.a } };
      c.border = { bottom: last ? { style: "thin", color: { argb: C.line } } : { style: "hair", color: { argb: C.hair } } };
    });
    const nf: Record<number, string> = { 6: NF.lot, 7: NF.dt, 8: NF.px, 9: NF.dt, 10: NF.px, 11: NF.dur, 12: NF.move, 13: NF.px, 14: NF.px, 15: NF.money, 16: NF.pct, 17: NF.r };
    for (const [k, f] of Object.entries(nf)) row.getCell(+k).numFmt = f;
    for (const k of [3, 4, 5]) row.getCell(k).alignment = { horizontal: "center" };
    row.getCell(5).font = { name: F, size: 10, bold: true, color: { argb: r.side === "BUY" ? C.buy : C.sell } };
    if (r.label) row.getCell(3).font = { name: F, size: 10, bold: true, color: { argb: r.label === "SL" ? C.sell : C.gold } };
  });
  // итоги
  const sumPnl = rows.reduce((a, r) => a + Number(r.d.net_profit), 0), wins = rows.filter(r => Number(r.d.net_profit) > 0).length;
  const T0 = (rows.length ? R1 : HR) + 2;
  const totals: [string, any, string][] = rows.length ? [
    ["Сделок (закрытий)", { formula: `COUNTA(B${R0}:B${R1})`, result: rows.length }, "0"],
    ["Позиций", { formula: `SUMPRODUCT(1/COUNTIF(B${R0}:B${R1},B${R0}:B${R1}))`, result: groups.length }, "0"],
    ["Прибыль, $", { formula: `SUM(O${R0}:O${R1})`, result: Math.round(sumPnl * 100) / 100 }, NF.money],
    ...(start ? [["Прибыль, % от старта", { formula: `SUM(O${R0}:O${R1})/${start}`, result: sumPnl / start }, NF.pct] as [string, any, string]] : []),
    ["Винрейт закрытий", { formula: `COUNTIF(O${R0}:O${R1},">0")/COUNTA(O${R0}:O${R1})`, result: wins / rows.length }, "0%"],
    ["Средняя длительность", { formula: `AVERAGE(K${R0}:K${R1})`, result: rows.reduce((a, r) => a + (r.tout - r.tin), 0) / rows.length / 86400000 }, NF.dur],
  ] : [["За этот период сделок нет", "", "@"]];
  totals.forEach(([label, v, f], k) => {
    const r = ws.getRow(T0 + k);
    r.getCell(1).value = label; ws.mergeCells(T0 + k, 1, T0 + k, 3);
    r.getCell(4).value = v; r.getCell(4).numFmt = f;
    for (let c = 1; c <= 4; c++) { const x = r.getCell(c); x.font = { name: F, size: 10, bold: true }; x.fill = { type: "pattern", pattern: "solid", fgColor: { argb: C.tot } }; }
  });
  const note = ws.getCell(T0 + totals.length + 1, 1);
  note.value = "Ход цены — разница выхода и входа в сторону сделки. R — результат части в единицах начального риска (расстояние до стопа), по доле лота; пусто, если стоп неизвестен.";
  note.font = { name: F, size: 9, italic: true, color: { argb: C.mut } };
  [10, 11, 7, 9, 9, 6, 17, 12, 17, 12, 13, 10, 11, 11, 12, 10, 12].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  if (rows.length) ws.autoFilter = { from: { row: HR, column: 1 }, to: { row: R1, column: H.length } };

  // ---- лист «По позициям» ----
  const ps = wb.addWorksheet("По позициям", { views: [{ state: "frozen", xSplit: 1, ySplit: 4, showGridLines: false }] });
  title(ps, [["По позициям: частичные закрытия (TP1, TP2…) собраны в одну строку", { size: 12, bold: true }], ["Новые позиции сверху. Все значения считаются формулами из листа «Сделки».", { color: { argb: C.mut } }]]);
  const PH = ["Позиция", "Символ", "Сторона", "Лот", "Вход", "Цена входа", "Закрыта", "Ср. цена выхода", "Частей", "Длительность", "Прибыль, $", "Прибыль, %", "Результат, R", "Итог"];
  const P0 = 5; head(ps, 4, PH);
  const rg = (col: string) => `Сделки!$${col}$${R0}:$${col}$${Math.max(R0, R1)}`;
  groups.forEach((g, i) => {
    const n = P0 + i, f = g[0], first = `MATCH(A${n},${rg("B")},0)`;
    const lots = g.reduce((a, r) => a + Number(r.d.lots || 0), 0), pnl = g.reduce((a, r) => a + Number(r.d.net_profit), 0);
    const lastOut = Math.max(...g.map(r => r.tout)), avgExit = lots ? g.reduce((a, r) => a + Number(r.d.lots || 0) * Number(r.d.price || 0), 0) / lots : null;
    const sign = f.side === "BUY" ? 1 : -1;
    const rr = f.entry != null && f.sl != null && Math.abs(f.entry - f.sl) > 0 && lots ? Math.round(g.reduce((a, r) => a + ((Number(r.d.price) - f.entry!) * sign / Math.abs(f.entry! - f.sl!)) * (Number(r.d.lots || 0) / lots), 0) * 100) / 100 : null;
    const tin = local(f.tin, info.tz), tout = local(lastOut, info.tz);
    const row = ps.getRow(n);
    row.values = [f.pos,
      { formula: `INDEX(${rg("D")},${first})`, result: f.d.symbol || "" }, { formula: `INDEX(${rg("E")},${first})`, result: f.side },
      { formula: `SUMIFS(${rg("F")},${rg("B")},A${n})`, result: Math.round(lots * 100) / 100 },
      { formula: `INDEX(${rg("G")},${first})`, result: tin }, { formula: `INDEX(${rg("H")},${first})`, result: f.entry },
      { formula: `_xlfn.MAXIFS(${rg("I")},${rg("B")},A${n})`, result: tout },
      { formula: `IFERROR(SUMPRODUCT((${rg("B")}=A${n})*${rg("F")}*${rg("J")})/D${n},"")`, result: avgExit },
      { formula: `COUNTIF(${rg("B")},A${n})`, result: g.length },
      { formula: `G${n}-E${n}`, result: serial(tout) - serial(tin) },
      { formula: `SUMIFS(${rg("O")},${rg("B")},A${n})`, result: Math.round(pnl * 100) / 100 },
      start ? { formula: `SUMIFS(${rg("P")},${rg("B")},A${n})`, result: pnl / start } : null,
      rr == null ? null : { formula: `SUMIFS(${rg("Q")},${rg("B")},A${n})`, result: rr },
      { formula: `IF(K${n}>0,"плюс",IF(K${n}<0,"минус","ноль"))`, result: pnl > 0 ? "плюс" : pnl < 0 ? "минус" : "ноль" }] as any;
    row.eachCell({ includeEmpty: true }, (c, col) => {
      if (col > PH.length) return;
      c.font = { name: F, size: 10 }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: i % 2 ? C.b : C.a } };
      c.border = { bottom: { style: "hair", color: { argb: C.hair } } };
    });
    const nf: Record<number, string> = { 4: NF.lot, 5: NF.dt, 6: NF.px, 7: NF.dt, 8: NF.px, 9: "0", 10: NF.dur, 11: NF.money, 12: NF.pct, 13: NF.r };
    for (const [k, fm] of Object.entries(nf)) row.getCell(+k).numFmt = fm;
    for (const k of [2, 3, 9, 14]) row.getCell(k).alignment = { horizontal: "center" };
    row.getCell(3).font = { name: F, size: 10, bold: true, color: { argb: f.side === "BUY" ? C.buy : C.sell } };
  });
  if (groups.length) {
    const PE = P0 + groups.length - 1, Q = PE + 2;
    const pnls = groups.map(g => g.reduce((a, r) => a + Number(r.d.net_profit), 0)), plus = pnls.filter(x => x > 0).length;
    const ps2: [string, any, string][] = [
      ["Позиций", { formula: `COUNTA(A${P0}:A${PE})`, result: groups.length }, "0"],
      ["В плюс", { formula: `COUNTIF(N${P0}:N${PE},"плюс")`, result: plus }, "0"],
      ["В минус", { formula: `COUNTIF(N${P0}:N${PE},"минус")`, result: pnls.filter(x => x < 0).length }, "0"],
      ["Винрейт позиций", { formula: `B${Q + 1}/B${Q}`, result: plus / groups.length }, "0%"],
      ["Прибыль, $", { formula: `SUM(K${P0}:K${PE})`, result: Math.round(pnls.reduce((a, b) => a + b, 0) * 100) / 100 }, NF.money],
      ["Лучшая позиция, $", { formula: `MAX(K${P0}:K${PE})`, result: Math.max(...pnls) }, NF.money],
      ["Худшая позиция, $", { formula: `MIN(K${P0}:K${PE})`, result: Math.min(...pnls) }, NF.money],
    ];
    ps2.forEach(([label, v, f], k) => {
      const r = ps.getRow(Q + k);
      r.getCell(1).value = label; r.getCell(2).value = v; r.getCell(2).numFmt = f;
      for (const c of [1, 2]) { const x = r.getCell(c); x.font = { name: F, size: 10, bold: true }; x.fill = { type: "pattern", pattern: "solid", fgColor: { argb: C.tot } }; }
    });
    ps.autoFilter = { from: { row: 4, column: 1 }, to: { row: PE, column: PH.length } };
  }
  [18, 9, 9, 7, 17, 12, 17, 13, 7, 12, 12, 10, 12, 8].forEach((w, i) => (ps.getColumn(i + 1).width = w));

  return Buffer.from(await wb.xlsx.writeBuffer());
}

const fmtDay = (d: string) => d.split("-").reverse().join(".");
