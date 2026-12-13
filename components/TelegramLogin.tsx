"use client";
import { useEffect, useRef, useState } from "react";

const MSG: Record<string, string> = {
  tg_unknown: "Этот Telegram не привязан ни к одному кабинету. Войдите по email и паролю, затем в кабинете нажмите «Подключить Telegram» — после этого можно входить через Telegram.",
  tg_sig: "Telegram не подтвердил вход. Нажмите кнопку ещё раз.",
  tg_fail: "Не получилось открыть кабинет. Войдите по email и паролю.",
  tg_off: "Вход через Telegram сейчас выключен. Войдите по email и паролю.",
};

/** Кнопка «Войти через Telegram» — официальный виджет. Работает на домене, заданном боту в @BotFather (/setdomain).
 *  Виджет отдаёт подписанные данные странице, страница — серверу; сервер ставит cookie сессии в ответ. */
export default function TelegramLogin({ bot }: { bot: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<{ busy?: boolean; err?: string }>({});
  useEffect(() => {
    (window as any).onTelegramAuth = async (user: Record<string, unknown>) => {
      setState({ busy: true });
      try {
        const r = await fetch("/api/telegram/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(user), credentials: "same-origin" });
        const j = await r.json();
        if (j.ok) { location.href = "/dashboard"; return; }
        setState({ err: MSG[j.e] || MSG.tg_fail });
      } catch { setState({ err: MSG.tg_fail }); }
    };
    const el = box.current;
    if (!el || el.childElementCount) return;
    const s = document.createElement("script");
    s.src = "https://telegram.org/js/telegram-widget.js?22";
    s.async = true;
    s.setAttribute("data-telegram-login", bot);
    s.setAttribute("data-size", "large");
    s.setAttribute("data-radius", "10");
    s.setAttribute("data-request-access", "write");
    s.setAttribute("data-onauth", "onTelegramAuth(user)");
    el.appendChild(s);
  }, [bot]);
  return <>
    <div ref={box} className="tglogin" />
    {state.busy && <p className="fine" role="status">Входим…</p>}
    {state.err && <div className="err" role="alert">{state.err}</div>}
  </>;
}
