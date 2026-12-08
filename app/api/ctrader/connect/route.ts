import { NextResponse } from "next/server";
import { siteOrigin } from "@/lib/env";
import { userClient, hasLeft } from "@/lib/supabase";
import { authorizeUrl } from "@/lib/ctrader";

// Начало подключения cTrader: метка в cookie доказывает, что подключение начал сам трейдер на нашем сайте.
export async function GET(req: Request) {
  const { data: { user } } = await userClient().auth.getUser();
  const base = siteOrigin(req);
  if (!user) return NextResponse.redirect(`${base}/login`);
  // Вышедший из челленджа счета не подключает
  const { data: me } = await userClient().from("profiles").select("*").eq("id", user.id).single();
  if (hasLeft(me as any)) return NextResponse.redirect(`${base}/dashboard`);
  const state = crypto.randomUUID();
  const res = NextResponse.redirect(authorizeUrl(`${base}/api/ctrader/callback`, state));
  res.cookies.set("ct_state", `${state}.${user.id}`, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 900, path: "/" });
  return res;
}
