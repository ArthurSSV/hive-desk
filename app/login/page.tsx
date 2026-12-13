import AuthForm from "@/components/AuthForm";
import { serviceClient } from "@/lib/supabase";
import { tgReady } from "@/lib/telegram";

export const dynamic = "force-dynamic";

const TG: Record<string, string> = {
  tg_unknown: "Этот Telegram не привязан ни к одному кабинету. Войдите по email и паролю, затем в кабинете нажмите «Подключить Telegram» — после этого можно входить через Telegram.",
  tg_sig: "Telegram не подтвердил вход или ссылка устарела. Нажмите кнопку ещё раз.",
  tg_fail: "Не получилось войти через Telegram. Войдите по email и паролю.",
  tg_off: "Вход через Telegram сейчас выключен. Войдите по email и паролю.",
};

export default async function Page({ searchParams }: { searchParams: { confirmed?: string; e?: string } }) {
  const e = searchParams.e || "";
  const notice = e === "link" ? "Ссылка устарела или уже использована. Запросите новую через «Забыли пароль?»." : TG[e] || (searchParams.confirmed ? "Email подтверждён. Войдите с вашим email и паролем." : undefined);
  // Имя бота — из «Правил» (заполняется кнопкой «Подключить бота»)
  let bot: string | null = null;
  if (tgReady()) {
    const { data } = await serviceClient().from("settings").select("rules").eq("id", 1).single();
    bot = (data as any)?.rules?.tg?.bot || null;
  }
  return <AuthForm mode="login" notice={notice} tgBot={bot} />;
}
