import { NextRequest, NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase";
import { tgReady, tgSecret, tgSendTo, appUrl } from "@/lib/telegram";

export const dynamic = "force-dynamic";

// Вебхук бота: «Start» по ссылке из кабинета привязывает чат к профилю. Ставится кнопкой в «Правилах».
export async function POST(req: NextRequest) {
  if (!tgReady() || req.headers.get("x-telegram-bot-api-secret-token") !== tgSecret()) return new NextResponse("forbidden", { status: 403 });
  const u = await req.json().catch(() => null);
  const m = u?.message;
  if (!m?.chat?.id || m.chat.type !== "private" || typeof m.text !== "string") return NextResponse.json({ ok: true });
  const chat = Number(m.chat.id), text = m.text.trim(), sb = serviceClient();

  if (text.startsWith("/start")) {
    const code = text.split(/\s+/)[1] || "";
    if (/^[a-f0-9]{16,64}$/.test(code)) {
      const { data: p } = await sb.from("profiles").select("*").eq("tg_code", code).maybeSingle();
      if (p) {
        // Один чат — один профиль: со старого профиля привязку снимаем
        await sb.from("profiles").update({ tg_chat_id: null }).eq("tg_chat_id", chat).neq("id", p.id);
        const nick = m.from?.username ? "@" + m.from.username : null;
        await sb.from("profiles").update({ tg_chat_id: chat, tg_code: null, ...(!p.telegram && nick ? { telegram: nick } : {}) }).eq("id", p.id);
        await tgSendTo(chat, `Готово, ${p.name || "трейдер"}! Telegram подключён к «Матрёшке — Челлендж».\n\n${p.role === "admin" ? "Сюда будут приходить уведомления колокольчика и итоги дня группы." : "Сюда будут приходить события по счёту, напоминание о дневнике и итоги дня группы."}\n\nОтключить: /stop или кнопка в кабинете.`);
        return NextResponse.json({ ok: true });
      }
    }
    await tgSendTo(chat, `Чтобы подключить уведомления, откройте кабинет и нажмите «Подключить Telegram»:\n${appUrl()}/dashboard\n\nСсылка из кабинета одноразовая — если она старая, нажмите кнопку ещё раз.`);
  } else if (text === "/stop") {
    const { data } = await sb.from("profiles").update({ tg_chat_id: null }).eq("tg_chat_id", chat).select("id");
    await tgSendTo(chat, data?.length ? "Уведомления отключены. Подключить снова можно в кабинете." : "Этот чат не подключён ни к одному кабинету.");
  } else {
    await tgSendTo(chat, `Я присылаю уведомления «Матрёшки — Челлендж» и не отвечаю на сообщения.\nКабинет: ${appUrl()}/dashboard`);
  }
  return NextResponse.json({ ok: true });
}
