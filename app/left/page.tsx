import { redirect } from "next/navigation";
import { userClient, hasLeft, type Profile } from "@/lib/supabase";
import { signOut } from "@/app/actions";

export const dynamic = "force-dynamic";

const fmt = (d: string) => d.split("-").reverse().join(".");

// Экран для вышедших из челленджа с закрытым входом
export default async function Left() {
  const sb = userClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) redirect("/login");
  const { data: p } = await sb.from("profiles").select("*").eq("id", user.id).single();
  if (!hasLeft(p as Profile) || (p as Profile).left_access !== "block") redirect("/");
  return (
    <div className="auth">
      <div><h1>Участие в челлендже завершено</h1>
        <p className="sub">Ваше участие закончилось {fmt(String((p as Profile).left_at))}. Если это ошибка, напишите администратору.</p></div>
      <form action={signOut} className="panel" style={{ display: "grid", gap: 12 }}>
        <button className="btn" type="submit">Выйти</button>
      </form>
    </div>
  );
}
