import { createHash } from "crypto";

const token = () => process.env.TELEGRAM_BOT_TOKEN || "";
export const tgReady = () => !!token();

/** Вызов Bot API. Без токена — ничего не делает. */
export async function tgApi(method: string, body: Record<string, unknown>): Promise<any> {
  if (!token()) return null;
  try {
    const r = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    return await r.json();
  } catch { return null; }
}

/** Сообщение в общий чат админов (TELEGRAM_CHAT_ID), как раньше. */
export async function sendTelegram(text: string) {
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (chat) await tgApi("sendMessage", { chat_id: chat, text, disable_web_page_preview: true });
}

/** Личное сообщение человеку, который подключил бота. */
export async function tgSendTo(chatId: number | string | null | undefined, text: string): Promise<boolean> {
  if (!chatId) return false;
  const r = await tgApi("sendMessage", { chat_id: chatId, text, disable_web_page_preview: true });
  return !!r?.ok;
}

/** Секрет вебхука выводим из токена: отдельная переменная не нужна. */
export const tgSecret = () => createHash("sha256").update("hive-desk-webhook:" + token()).digest("hex").slice(0, 48);

/** «@ivan_petrov» из того, что ввёл человек (ник, @ник или ссылка t.me/ник); null — если не похоже на ник. */
export function normTg(v: unknown): string | null {
  const s = String(v ?? "").trim().replace(/^(https?:\/\/)?(t\.me|telegram\.me)\//i, "").replace(/^@+/, "");
  return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(s) ? "@" + s : null;
}

/** Адрес сайта для ссылок в сообщениях бота. */
export const appUrl = () => (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "https://hive-desk.onrender.com").replace(/\/$/, "");
