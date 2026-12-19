import "./globals.css";
import { FxPill } from "@/components/FxDay";
import { viewerTz } from "@/lib/tz";
import Link from "next/link";
import type { Metadata } from "next";
import { userClient, hasLeft } from "@/lib/supabase";
import { signOut } from "./actions";
import NotificationBell from "@/components/NotificationBell";
import { supabaseUrl, anonKey } from "@/lib/env";
import TzCookie from "@/components/TzCookie";
import NavLinks from "@/components/NavLinks";
import ThemeToggle from "@/components/ThemeToggle";
import { cookies } from "next/headers";
import { normalizeRules, nyActive } from "@/lib/rules";
import { dayKey } from "@/lib/engine";
import { serviceClient } from "@/lib/supabase";
import Holiday, { NyBanner } from "@/components/Holiday";

export const metadata: Metadata = { title: "Матрёшка — Челлендж", description: "Отчётность группы по проп-челленджу" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const sb = userClient();
  const { data: { user } } = await sb.auth.getUser();
  const { data: profile } = user ? await sb.from("profiles").select("*").eq("id", user.id).single() : { data: null };
  const admin = profile?.role === "admin";
  // Кнопка материала для трейдеров (и админов, которые тоже торгуют)
  // Вышедшим из челленджа материалы не показываем; с закрытым входом — только кнопка «Выйти»
  const left = hasLeft(profile as any), blocked = left && (profile as any)?.left_access === "block";
  const trader = !!profile && (!admin || !!profile.is_trader) && !left;
  // Настройки группы: материал для трейдеров и новогоднее оформление (одно чтение на страницу)
  const R = normalizeRules((await serviceClient().from("settings").select("rules").eq("id", 1).single()).data?.rules);
  const guide = trader ? R.guide : null;
  const ny = nyActive(R, dayKey(new Date(), R.tz)) ? R.ny! : null;
  const theme = cookies().get("theme")?.value === "light" ? "light" : "dark";
  return (
    <html lang="ru" data-theme={theme}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@500;600;700;800&family=JetBrains+Mono:wght@400;600;700&display=swap" />
      </head>
      <body>
        <TzCookie current={cookies().get("tz")?.value ?? null} />
        <header className="top"><div className="wrap">
          <Link prefetch={false} href="/" className="brand" style={{ color: "inherit", textDecoration: "none" }}>
            <svg width="24" height="28" viewBox="0 0 24 28" aria-hidden="true"><path d="M12 1.5c3.3 0 5.6 2.6 5.6 5.7 0 1.3-.4 2.4-1 3.4 2.6 1.6 4.4 4.6 4.4 8.3 0 5-4 7.6-9 7.6s-9-2.6-9-7.6c0-3.7 1.8-6.7 4.4-8.3-.6-1-1-2.1-1-3.4 0-3.1 2.3-5.7 5.6-5.7z" fill="none" stroke="var(--gold)" strokeWidth="1.6" /><circle cx="12" cy="7.4" r="2.6" fill="var(--gold)" /><path d="M7.6 18.6c1.2 1.6 2.8 2.4 4.4 2.4s3.2-.8 4.4-2.4" fill="none" stroke="var(--gold)" strokeWidth="1.6" strokeLinecap="round" />
              {ny?.hat && <g className="nyhat"><path d="M7.4 2.2C8 -1.6 11.2 -3.9 15 -3.3c2.4.4 4.2 1.9 5.4 4.1l-1.5.9c-.9-1.3-1.9-2.2-3.2-2.6.9.9 1.3 2 1.4 3.2z" fill="#C8362B" /><rect x="6.4" y="1.3" width="11.4" height="2.3" rx="1.15" fill="#F6F1E6" /><circle cx="20.1" cy="1.6" r="1.6" fill="#F6F1E6" /></g>}</svg>
            <span>Матрёшка<span className="bx"> — Челлендж</span></span>
          </Link>
          {guide?.show && guide.file && (
            <a className="guide" href="/guide" target="_blank" rel="noopener" title="Откроется PDF, его можно скачать">
              <span className="ic" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v11" /><path d="m7 10 5 5 5-5" /><path d="M5 20h14" /></svg></span>
              <span><b>{guide.title}</b><small>PDF{guide.note ? ` · ${guide.note}` : ""}</small></span>
            </a>)}
          {user && <FxPill tz={viewerTz()} />}
          {user && (
            <nav className="tabs" aria-label="Разделы">
              <NavLinks items={[
                ...(admin ? [["/admin", "Группа"], ["/admin/summary", "Сводка"], ["/admin/teams", "Команды"], ["/admin/rules", "Правила"]] as [string, string][] : []),
                ...((!admin || profile?.is_trader) && !blocked ? [["/dashboard", "Мой кабинет"]] as [string, string][] : []),
              ]} />
            </nav>
          )}
          {user && (
            <div className="tools">
              {ny && <Holiday cfg={ny} />}
              {admin && <NotificationBell url={supabaseUrl()} anon={anonKey()} />}
              <ThemeToggle />
              <form action={signOut}><button className="signout" type="submit">Выйти</button></form>
            </div>
          )}
          {!user && <span className="tools" style={{ marginLeft: "auto" }}>{ny && <Holiday cfg={{ ...ny, music: false }} />}<ThemeToggle /></span>}
        </div></header>
        <div className="wrap"><main>{user && ny?.banner && <NyBanner />}{children}</main></div>
      </body>
    </html>
  );
}
