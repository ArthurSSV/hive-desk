import { redirect } from "next/navigation";
import { requireUser, hasLeft } from "@/lib/supabase";
import { traderBundle } from "@/lib/data";
import TraderView from "@/components/TraderView";
import TelegramPanel from "@/components/TelegramPanel";
import { tgReady } from "@/lib/telegram";

export const dynamic = "force-dynamic";

export default async function Dashboard({ searchParams }: { searchParams: { jd?: string; js?: string; je?: string; tg?: string } }) {
  const { sb, profile } = await requireUser();
  if (profile.role === "admin" && !profile.is_trader) redirect("/admin");
  const b = await traderBundle(sb, profile.id);
  // Telegram: без ника — просим сверху; с ником — блок внизу кабинета
  const tg = hasLeft(profile) ? null : <TelegramPanel p={profile} botReady={tgReady() && !!(b.rules as any).tg?.bot} back="/dashboard" note={searchParams.tg} events="события по счёту, напоминание о дневнике и итоги дня группы" />;
  const top = !(profile as any).telegram || !!searchParams.tg;
  return <>
    {top && tg}
    <TraderView b={b} mode="self" journalDay={searchParams.jd} journalSaved={!!searchParams.js} journalError={searchParams.je === "window"} journalRequired={searchParams.je === "required"} />
    {!top && tg}
  </>;
}
