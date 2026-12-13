import { NextResponse, type NextRequest } from "next/server";
import { createHash, createHmac, timingSafeEqual } from "crypto";
import { siteOrigin } from "@/lib/env";
import { createServerClient } from "@supabase/ssr";
import { serviceClient } from "@/lib/supabase";
import { supabaseUrl, anonKey } from "@/lib/env";

export const dynamic = "force-dynamic";

// Вход через Telegram (виджет на /login). Telegram подписывает данные токеном бота — проверяем подпись,
// находим профиль, к которому этот Telegram уже привязан кнопкой «Подключить Telegram», и открываем сессию.
export async function GET(req: NextRequest) {
  const back = (e: string) => NextResponse.redirect(new URL(`/login?e=${e}`, siteOrigin(req)));
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return back("tg_off");
  const q = req.nextUrl.searchParams, hash = q.get("hash") || "";
  const check = [...q.entries()].filter(([k]) => k !== "hash").sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n");
  const want = createHmac("sha256", createHash("sha256").update(token).digest()).update(check).digest("hex");
  const okSig = hash.length === want.length && timingSafeEqual(Buffer.from(hash), Buffer.from(want));
  const age = Date.now() / 1000 - Number(q.get("auth_date") || 0);
  if (!okSig || !(age >= -60 && age < 600)) return back("tg_sig"); // подпись не сошлась или данным больше 10 минут

  const svc = serviceClient();
  const { data: p } = await svc.from("profiles").select("id,email").eq("tg_chat_id", Number(q.get("id"))).maybeSingle();
  if (!p?.email) return back("tg_unknown");

  // Одноразовый токен входа без письма: сервер сразу подтверждает его и ставит cookie сессии
  const { data: link, error } = await svc.auth.admin.generateLink({ type: "magiclink", email: p.email });
  const token_hash = link?.properties?.hashed_token;
  if (error || !token_hash) return back("tg_fail");
  // Cookie сессии пишем прямо в ответ-редирект, иначе браузер может её не получить
  const res = NextResponse.redirect(new URL("/dashboard", siteOrigin(req)));
  const sb = createServerClient(supabaseUrl(), anonKey(), {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: list => list.forEach(({ name, value, options }) => res.cookies.set(name, value, options)),
    },
  });
  const { error: e2 } = await sb.auth.verifyOtp({ type: "magiclink", token_hash });
  if (e2) return back("tg_fail");
  return res;
}
