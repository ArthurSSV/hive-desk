import { saveTelegram, tgLink, tgUnlink } from "@/app/actions";

const NOTE: Record<string, [string, string]> = {
  saved: ["l-green", "Ник Telegram сохранён."],
  bad: ["l-red", "Не похоже на ник Telegram. Нужен вид @username: латиница, цифры и «_», от 5 символов."],
  off: ["l-green", "Уведомления в Telegram отключены."],
  nobot: ["l-yellow", "Бот ещё не настроен. Админ включает его в «Правилах» → «Telegram-бот»."],
  migrate: ["l-red", "Нужна миграция 018_telegram.sql в Supabase — сообщите админу."],
};

/** Ник Telegram и подключение бота. Трейдер — в кабинете, админ — в «Правилах». */
export default function TelegramPanel({ p, botReady, back, note, events }: { p: any; botReady: boolean; back: string; note?: string; events: string }) {
  const linked = !!p?.tg_chat_id, nick: string | null = p?.telegram || null, n = note ? NOTE[note] : null;
  return (
    <section className={`panel tgpanel${nick ? "" : " tgneed"}`}>
      <div className="ph"><h2>Telegram</h2>{linked ? <span className="pill l-green"><span className="dot" />Бот подключён</span> : nick ? <span className="pill l-none"><span className="dot" />Бот не подключён</span> : <span className="pill l-yellow"><span className="dot" />Укажите ник</span>}</div>
      {n && <div className={`w ${n[0]} notice`} style={{ marginBottom: 10 }}>{n[1]}</div>}
      <div className="tgrow">
        {nick
          ? <details className="tgnick"><summary><span className="fine">Ваш ник</span> <b>{nick}</b> <span className="fine tgedit">изменить</span></summary>
              <form action={saveTelegram} className="tgform"><input type="hidden" name="back" value={back} /><input name="telegram" defaultValue={nick} aria-label="Ник Telegram" autoCapitalize="off" spellCheck={false} /><button className="btn ghost" type="submit">Сохранить</button></form></details>
          : <form action={saveTelegram} className="tgform"><input type="hidden" name="back" value={back} />
              <label className="field" htmlFor="tg-nick" style={{ flex: "1 1 220px" }}>Ваш ник Telegram — обязателен, по нему с вами свяжутся<input id="tg-nick" name="telegram" placeholder="@username" required autoCapitalize="off" spellCheck={false} /></label>
              <button className="btn" type="submit">Сохранить</button></form>}
        {linked
          ? <form action={tgUnlink} className="tgbot"><input type="hidden" name="back" value={back} /><span className="fine">Сюда приходят: {events}. Теперь можно входить в кабинет кнопкой «Войти через Telegram».</span><button className="btn ghost" type="submit">Отключить</button></form>
          : <form action={tgLink} className="tgbot"><span className="fine">{botReady ? `Бот пришлёт: ${events}. Нажмите кнопку, в Telegram — «Start».` : "Уведомления в Telegram появятся, когда админ настроит бота."}</span>{botReady && <button className="btn" type="submit">Подключить Telegram</button>}</form>}
      </div>
    </section>
  );
}
