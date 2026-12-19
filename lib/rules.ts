export type Rules = {
  p1: number;        // цель фазы 1, %
  p2: number;        // цель фазы 2, %
  daily: number;     // дневной лимит убытка, %
  max: number;       // общий лимит просадки, %
  minDays: number;   // мин. прибыльных дней
  profitDayPct: number; // день считается прибыльным от, %
  zoneGreen1: number; // зелёный «цель близко» в фазе 1: результат от, %
  zoneGreen2: number; // то же в фазе 2
  zoneGreenF: number; // то же на funded-счёте
  zoneYellow: number; // жёлтый «предупреждение»: результат ≤, % (отрицательное)
  zoneRed: number;    // красный «буксир»: результат ≤, % (отрицательное)
  redDaily: number;  // красный флаг: убыток за день от, %
  redDD: number;     // красный флаг: просадка от, %
  tz: string;        // часовой пояс торгового дня (сброс дневного лимита)
  groupStart: string | null; // старт челленджа группы: с этого дня считается групповая статистика
  guide: Guide | null; // материал для трейдеров: кнопка в шапке
  tg?: TgCfg;         // Telegram-бот: что и когда присылать
  ny?: NyCfg;         // новогоднее оформление
};

export type Guide = { title: string; note: string; show: boolean; file: string | null; name: string | null; size: number | null; at: string | null };
export const DEFAULT_GUIDE: Guide = { title: "Выход из просадки", note: "автор Артур", show: true, file: null, name: null, size: null, at: null };
export const GUIDE_BUCKET = "materials";

/** Бот: имя (заполняется кнопкой «Подключить бота»), часы по часовому поясу торгового дня, какие сообщения слать. */
export type TgCfg = { bot: string | null; journal: boolean; journalHour: number; summary: boolean; summaryHour: number; events: boolean; bell: boolean };
/** Новогоднее оформление: общий выключатель, даты (по часовому поясу торгового дня) и части по отдельности. */
export type NyCfg = { on: boolean; from: string; to: string; snow: boolean; garland: boolean; hat: boolean; banner: boolean; glow: boolean; music: boolean };
export const DEFAULT_NY: NyCfg = { on: true, from: "2026-12-19", to: "2027-01-10", snow: true, garland: true, hat: true, banner: true, glow: true, music: true };
/** Оформление сейчас включено и сегодня в пределах дат. */
export const nyActive = (r: Rules, today: string) => !!r.ny?.on && today >= r.ny.from && today <= r.ny.to;
export const DEFAULT_TG: TgCfg = { bot: null, journal: true, journalHour: 21, summary: true, summaryHour: 22, events: true, bell: true };

export const DEFAULT_RULES: Rules = { p1: 8, p2: 5, daily: 5, max: 10, minDays: 3, profitDayPct: 0.5, zoneGreen1: 6, zoneGreen2: 4, zoneGreenF: 4, zoneYellow: -2, zoneRed: -5, redDaily: 3, redDD: 7, tz: "UTC", groupStart: "2026-11-09", guide: null };

export function normalizeRules(r: Partial<Rules> | null | undefined): Rules {
  const x = { ...DEFAULT_RULES, ...(r || {}) };
  return { ...x, guide: { ...DEFAULT_GUIDE, ...(x.guide || {}) }, tg: { ...DEFAULT_TG, ...(x.tg || {}) }, ny: { ...DEFAULT_NY, ...(x.ny || {}) } };
}

export const PHASE_LABEL: Record<number, string> = { 1: "Фаза 1", 2: "Фаза 2", 3: "Funded" };
export const STATUS_LABEL: Record<string, string> = { active: "Активен", passed: "Пройдено", failed: "Дохлик" };
export const LEVEL_LABEL: Record<string, string> = { green: "Цель близко", work: "В работе", yellow: "Предупреждение", red: "Буксир", failed: "Failed", none: "Нет данных" };

export type Zone = "green" | "work" | "yellow" | "red";

/** Зона светофора по результату фазы (% от начального баланса). */
export function zoneOf(totalPct: number, phase: number, R: Rules): Zone {
  const v = Number(totalPct) || 0;
  if (v <= R.zoneRed) return "red";
  if (v <= R.zoneYellow) return "yellow";
  const g = phase === 1 ? R.zoneGreen1 : phase === 2 ? R.zoneGreen2 : R.zoneGreenF;
  return v >= g ? "green" : "work";
}
