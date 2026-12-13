import { NextResponse, type NextRequest } from "next/server";
import { createHash, createHmac, timingSafeEqual } from "crypto";
import { createServerClient } from "@supabase/ssr";
import { siteOrigin, supabaseUrl, anonKey } from "@/lib/env";
import { serviceClient } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// Вход через Telegram (виджет на /login). Telegram подписывает данные токеном бота — проверяем подпись,
// находим профиль, к которому этот Telegram уже привязан кнопкой «Подключить Telegram», и открываем сессию.
// POST — основной путь (виджет передаёт данные странице, страница — сюда); GET — запасной (data-auth-url).

type Out = { ok: true } | { ok: false; e: string; detail?: string };

async function login(data: Record<string, string>, res: NextResponse, req: NextRequest): Promise<Out> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false, e: "tg_off" };
  const hash = String(data.hash || "");
  const check = Object.keys(data).filter(k => k !== "hash" && data[k] != null && data[k] !== "").sort().map(k => `${k}=${data[k]}`).join("\n");
  const want = createHmac("sha256", createHash("sha256").update(token).digest()).update(check).digest("hex");
  const okSig = hash.length === want.length && timingSafeEqual(Buffer.from(hash), Buffer.from(want));
  const age = Date.now() / 1000 - Number(data.auth_date || 0);
  if (!okSig) return { ok: false, e: "tg_sig" };
  if (!(age >= -300 && age < 3600)) return { ok: false, e: "tg_sig", detail: "old" };

  const svc = serviceClient();
  const { data: p, error: pe } = await svc.from("profiles").select("id,email").eq("tg_chat_id", Number(data.id)).maybeSingle();
  if (pe) return { ok: false, e: "tg_fail", detail: pe.message };
  if (!p?.email) return { ok: false, e: "tg_unknown" };

  // Одноразовый токен входа без письма: сервер сразу подтверждает его и пишет cookie сессии в ответ
  const { data: link, error } = await svc.auth.admin.generateLink({ type: "magiclink", email: p.email });
  const token_hash = link?.properties?.hashed_token;
  if (error || !token_hash) return { ok: false, e: "tg_fail", detail: error?.message || "no token" };
  const sb = createServerClient(supabaseUrl(), anonKey(), {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: list => list.forEach(({ name, value, options }) => res.cookies.set(name, value, options)),
    },
  });
  const { data: v, error: e2 } = await sb.auth.verifyOtp({ type: "magiclink", token_hash });
  if (e2 || !v?.session) return { ok: false, e: "tg_fail", detail: e2?.message || "no session" };
  return { ok: true };
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const data: Record<string, string> = {};
  for (const [k, v] of Object.entries(body || {})) if (v != null) data[k] = String(v);
  const res = NextResponse.json({ ok: true });
  const out = await login(data, res, req);
  if (out.ok) return res;
  if (out.detail) console.log("tg login:", out.e, out.detail);
  return NextResponse.json(out, { status: 200 });
}

export async function GET(req: NextRequest) {
  const data = Object.fromEntries(req.nextUrl.searchParams.entries());
  const res = NextResponse.redirect(new URL("/dashboard", siteOrigin(req)));
  const out = await login(data, res, req);
  if (out.ok) return res;
  if (out.detail) console.log("tg login:", out.e, out.detail);
  return NextResponse.redirect(new URL(`/login?e=${out.e}`, siteOrigin(req)));
}
