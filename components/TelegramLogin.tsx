"use client";
import { useEffect, useRef } from "react";

/** Кнопка «Войти через Telegram» — официальный виджет. Работает на домене, заданном боту в @BotFather (/setdomain). */
export default function TelegramLogin({ bot }: { bot: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || el.childElementCount) return;
    const s = document.createElement("script");
    s.src = "https://telegram.org/js/telegram-widget.js?22";
    s.async = true;
    s.setAttribute("data-telegram-login", bot);
    s.setAttribute("data-size", "large");
    s.setAttribute("data-radius", "10");
    s.setAttribute("data-request-access", "write");
    s.setAttribute("data-auth-url", `${location.origin}/api/telegram/login`);
    el.appendChild(s);
  }, [bot]);
  return <div ref={box} className="tglogin" />;
}
