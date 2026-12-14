import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { supabaseUrl, anonKey, serviceKey } from "./env";

const URL = supabaseUrl;
const ANON = anonKey;

/** Клиент от имени вошедшего пользователя (действуют правила RLS). */
export function userClient() {
  const store = cookies();
  return createServerClient(URL(), ANON(), {
    cookies: {
      getAll: () => store.getAll(),
      setAll: list => {
        try { list.forEach(({ name, value, options }) => store.set(name, value, options)); } catch { /* вызов из Server Component */ }
      },
    },
  });
}

/** Серверный клиент с service role: только для API-роутов и воркера. */
let svc: SupabaseClient | null = null;
export function serviceClient(): SupabaseClient {
  return (svc ??= createClient(URL(), serviceKey(), { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }));
}

export type Profile = { id: string; name: string; email: string; role: "trader" | "admin"; wallet: string | null; created_at: string; is_trader?: boolean;
  left_at?: string | null; left_access?: "view" | "block" | null; left_note?: string | null };

/** Вышел из челленджа (миграция 017). Админов не касается. */
export const hasLeft = (p: Pick<Profile, "role" | "left_at"> | null | undefined) => !!p && p.role !== "admin" && !!p.left_at;

export async function requireUser(): Promise<{ sb: ReturnType<typeof userClient>; profile: Profile }> {
  const sb = userClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await sb.from("profiles").select("*").eq("id", user.id).single();
  if (!profile) redirect("/login?e=profile");
  // Вышел из челленджа с закрытым входом — только экран «участие завершено»
  if (hasLeft(profile as Profile) && (profile as Profile).left_access === "block") redirect("/left");
  return { sb, profile: profile as Profile };
}

export async function requireAdmin() {
  const r = await requireUser();
  if (r.profile.role !== "admin") redirect("/dashboard");
  return r;
}
