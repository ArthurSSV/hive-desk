import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/supabase";
import { traderBundle, leftAt } from "@/lib/data";
import { dayKey } from "@/lib/engine";
import TraderView from "@/components/TraderView";
import ConfirmRemove from "@/components/ConfirmRemove";
import SyncButton from "@/components/SyncButton";
import { adminAccountAction, confirmAccount, sendPasswordReset, syncUser, setLeft, clearLeft, saveTelegram } from "@/app/actions";
import ConfirmButton from "@/components/ConfirmButton";
import { PHASE_LABEL } from "@/lib/rules";
import { usd } from "@/components/ui";
import { viewerTz } from "@/lib/tz";

export const dynamic = "force-dynamic";

export default async function TraderCard({ params, searchParams }: { params: { id: string }; searchParams: { ok?: string; e?: string; tg?: string } }) {
  const { sb } = await requireAdmin();
  const b = await traderBundle(sb, params.id, { archive: true });
  if (!b.profile) notFound();
  const lf = leftAt(b.profile), canLeave = b.profile.role !== "admin";
  const fmtDay = (d: string) => d.split("-").reverse().join(".");
  return (
    <>
      <div className="head"><Link prefetch={false} href="/admin" className="fine">← Вся группа</Link>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}><SyncButton action={syncUser} user={params.id} label="Синхронизировать сейчас" />
        <form action={sendPasswordReset}><input type="hidden" name="user" value={params.id} /><button className="btn ghost" type="submit" title={`Письмо уйдёт на ${b.profile.email}`}>Отправить ссылку для сброса пароля</button></form></div></div>
      {lf && <div className="w l-yellow notice leftbanner"><b>Вышел из челленджа {fmtDay(lf)}</b><span>{b.profile.left_access === "block" ? "Вход закрыт." : "Доступен только просмотр своей истории."} После этой даты не синхронизируется и не попадает в «Сводку».{b.profile.left_note ? ` Заметка: ${b.profile.left_note}` : ""}</span></div>}
      {searchParams.ok === "left" && <div className="w l-green notice">Выход из челленджа сохранён.</div>}
      {searchParams.ok === "back" && <div className="w l-green notice">Трейдер возвращён в челлендж. Синхронизация возобновится в ближайшие минуты.</div>}
      {searchParams.e === "left" && <div className="w l-red notice">Укажите дату выхода.</div>}
      {searchParams.e === "migrate17" && <div className="w l-red notice">Сначала выполните в Supabase SQL из файла supabase/migrations/017_left.sql.</div>}
      {searchParams.ok === "reset" && <div className="w l-green notice">Письмо со ссылкой для нового пароля отправлено на {b.profile.email}. Ссылка действует 1 час.</div>}
      {searchParams.e === "reset" && <div className="w l-red notice">Не удалось отправить письмо. Возможно, лимит писем: подождите минуту и попробуйте снова.</div>}
      {searchParams.ok === "account" && <div className="w l-green notice">Счёт подтверждён, статистика пересчитана.</div>}
      {searchParams.e === "account" && <div className="w l-red notice">Укажите этап и начальный баланс не меньше $100.</div>}
      {b.acc && (
        <section className="panel">
          <div className="ph"><h2>Счёт челленджа</h2>{b.acc.balance_locked ? <span className="pill l-green"><span className="dot" />Подтверждён</span> : <span className="pill l-yellow"><span className="dot" />Ждёт подтверждения</span>}</div>
          <form action={confirmAccount} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end" }}>
            <input type="hidden" name="id" value={b.acc.id} /><input type="hidden" name="user" value={params.id} />
            <label className="field" htmlFor="ca-phase">Этап<select id="ca-phase" name="phase" defaultValue={b.acc.phase}><option value="1">Фаза 1</option><option value="2">Фаза 2</option><option value="3">Funded</option></select></label>
            <label className="field" htmlFor="ca-init">Начальный баланс, $<input id="ca-init" name="initial" type="number" min="100" step="1" defaultValue={b.acc.initial_balance ?? ""} required /></label>
            <button className="btn" type="submit">{b.acc.balance_locked ? "Сохранить" : "Подтвердить"}</button>
            {b.acc.balance_locked && <button className="btn ghost" type="submit" name="lock" value="0">Разрешить трейдеру менять</button>}
          </form>
          <form action={adminAccountAction} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
            <input type="hidden" name="id" value={b.acc.id} /><input type="hidden" name="user" value={params.id} />
            {b.acc.manual_failed
              ? <><span className="pill l-failed"><span className="dot" />Отмечен Failed вручную</span><button className="btn ghost" type="submit" name="act" value="unfail">Снять отметку</button></>
              : <ConfirmButton name="act" value="fail" label="Отметить Failed" question="Проп закрыл этот счёт? Статус станет Failed." yes="Да, отметить" />}
            <span className="fine">Для случаев, когда проп закрыл счёт по причине, которую не видно по цифрам. Отметку можно снять.</span>
          </form>
          <p className="fine" style={{ marginTop: 10 }}>{b.acc.balance != null ? <>Текущий баланс в cTrader: <b className="mono" style={{ color: "var(--gold2)" }}>{usd(b.acc.balance)}</b> · </> : null}Сверьте с Account Size в кабинете FundedHive. После подтверждения трейдер не может изменить этап и баланс.</p>
        </section>)}
      {searchParams.e === "migrate" && <div className="w l-red notice">Сначала выполните в Supabase SQL из файла supabase/migrations/011_manual_failed.sql.</div>}
      {["fail", "unfail"].includes(searchParams.ok || "") && <div className="w l-green notice">{searchParams.ok === "fail" ? "Счёт отмечен как Failed." : "Ручная отметка Failed снята."}</div>}
      {searchParams.e === "migrate14" && <div className="w l-red notice">Сначала выполните в Supabase SQL из файла supabase/migrations/014_archive.sql.</div>}
      {["archive", "unarchive"].includes(searchParams.ok || "") && <div className="w l-green notice">{searchParams.ok === "archive" ? "Счёт перенесён в архив. Его история остаётся в прошлых днях «Сводки»." : "Счёт возвращён из архива и снова отслеживается."}</div>}
      {b.acc && (b.acc as any).archived && <div className="w l-yellow notice">Счёт #{b.acc.trader_login || b.acc.ctid_trader_account_id} в архиве: не синхронизируется и не показывается в «Группе». Ниже — его история.</div>}
      {["remove", "reject"].includes(searchParams.ok || "") && <div className="w l-green notice">{searchParams.ok === "remove" ? "Счёт удалён вместе с историей." : "Запрос на удаление отклонён."}</div>}
      {b.accounts.some(a => !a.removed) && (
        <section className="panel">
          <div className="ph"><h2>Счета трейдера</h2><span className="fine">{b.accounts.filter(a => !a.removed).length} подключено</span></div>
          <div style={{ display: "grid", gap: 10 }}>{b.accounts.filter(a => !a.removed).map(a => (
            <div className="acc" key={a.id}>
              <div style={{ minWidth: 0 }}>
                <b>#{a.trader_login || a.ctid_trader_account_id}</b> <span className="fine">{a.broker_name || ""} · {a.is_live ? "live" : "demo"}{a.balance != null ? ` · баланс ${usd(a.balance)}` : ""}</span>
                <div className="fine">{(a as any).archived ? <span style={{ color: "var(--amber)" }}>В архиве · {PHASE_LABEL[a.phase]}{a.status === "failed" ? " · Failed" : ""}</span> : a.active ? <span className="ok">Отслеживается · {PHASE_LABEL[a.phase]}</span> : "Не отслеживается"}</div>
                {a.delete_requested_at && <div className="fine" style={{ color: "var(--amber)" }}>⚠ Трейдер просит удалить счёт · {new Date(a.delete_requested_at).toLocaleString("ru-RU", { timeZone: viewerTz(), day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</div>}
              </div>
              <form action={adminAccountAction} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <input type="hidden" name="id" value={a.id} /><input type="hidden" name="user" value={params.id} />
                {(a as any).archived
                  ? <button className="btn ghost" type="submit" name="act" value="unarchive">Вернуть из архива</button>
                  : <ConfirmButton name="act" value="archive" label="В архив" question="Перенести счёт в архив? Синхронизация остановится, история сохранится." yes="Да, в архив" />}
                <ConfirmButton name="act" value="remove" label={a.delete_requested_at ? "Подтвердить удаление" : "Удалить"} question="Удалить счёт и всю его историю сделок?" />
                {a.delete_requested_at && <button className="btn ghost" type="submit" name="act" value="reject">Отклонить</button>}
              </form>
            </div>))}</div>
          <p className="fine" style={{ marginTop: 10 }}>Выбывший счёт отправляйте в архив: он уйдёт из «Группы», а его результаты останутся в прошлых днях «Сводки». Удаление — только для ошибочно подключённых счетов: удалённый счёт пропадает вместе с историей. Если трейдер снова подключит его через cTrader, он появится как новый и будет ждать подтверждения баланса.</p>
        </section>)}
      <TraderView b={b} mode="admin" />
      <section className="panel"><div className="ph"><h2>Контакты</h2>{b.profile.tg_chat_id ? <span className="pill l-green"><span className="dot" />Бот подключён</span> : <span className="pill l-none"><span className="dot" />Бот не подключён</span>}</div>
        {searchParams.tg === "saved" && <div className="w l-green notice" style={{ marginBottom: 10 }}>Ник Telegram сохранён.</div>}
        {searchParams.tg === "bad" && <div className="w l-red notice" style={{ marginBottom: 10 }}>Не похоже на ник Telegram: нужен вид @username.</div>}
        {searchParams.tg === "migrate" && <div className="w l-red notice" style={{ marginBottom: 10 }}>Сначала выполните в Supabase SQL из файла supabase/migrations/018_telegram.sql.</div>}
        <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "flex-end" }}>
          <div><span className="fine">Email</span><div><b>{b.profile.email}</b></div></div>
          <div><span className="fine">Telegram</span><div>{b.profile.telegram ? <a className="tglink" href={`https://t.me/${String(b.profile.telegram).replace(/^@/, "")}`} target="_blank" rel="noreferrer"><b>{b.profile.telegram}</b></a> : <span className="fine">не указан</span>}</div></div>
          <form action={saveTelegram} className="tgform" style={{ marginTop: 0 }}><input type="hidden" name="user" value={params.id} /><input type="hidden" name="back" value={`/admin/trader/${params.id}`} /><input name="telegram" placeholder="@username" defaultValue={b.profile.telegram || ""} aria-label="Ник Telegram" autoCapitalize="off" spellCheck={false} /><button className="btn ghost" type="submit">{b.profile.telegram ? "Изменить" : "Сохранить"}</button></form>
        </div>
      </section>
      <section className="panel"><div className="ph"><h2>Участие в челлендже</h2>{lf ? <span className="pill l-failed"><span className="dot" />Вышел {fmtDay(lf)}</span> : <span className="pill l-green"><span className="dot" />Участвует</span>}</div>
        {canLeave && (lf
          ? <form action={clearLeft} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 14 }}>
              <input type="hidden" name="user" value={params.id} />
              <button className="btn" type="submit">Вернуть в челлендж</button>
              <span className="fine">Человек снова появится в «Группе» и «Сводке», синхронизация возобновится и подтянет пропущенные дни.</span>
            </form>
          : <details style={{ marginBottom: 14 }}><summary className="btn ghost" style={{ display: "inline-flex", color: "var(--red)", borderColor: "var(--red)" }}>Вышел из челленджа…</summary>
              <form action={setLeft} className="leftform" style={{ marginTop: 12 }}>
                <input type="hidden" name="user" value={params.id} />
                <label className="field" htmlFor="lf-day">Дата выхода — последний день, который ещё считается<input id="lf-day" name="left_at" type="date" required defaultValue={dayKey(new Date(), b.rules.tz)} /></label>
                <div className="opts"><span className="fine">Доступ после выхода</span>
                  <label className="opt"><input type="radio" name="left_access" value="view" defaultChecked /><span><b>Только просмотр своей истории</b><span className="fine">Может зайти и посмотреть свои дни, дневник и сделки. Подключить счёт и писать в дневник нельзя.</span></span></label>
                  <label className="opt"><input type="radio" name="left_access" value="block" /><span><b>Закрыть вход</b><span className="fine">При входе увидит сообщение, что участие завершено.</span></span></label>
                </div>
                <label className="field" htmlFor="lf-note">Заметка для админов (необязательно)<input id="lf-note" name="left_note" maxLength={200} placeholder="Например: вышел из клуба" /></label>
                <div><button className="btn" type="submit">Сохранить</button></div>
                <p className="fine" style={{ margin: 0 }}>Результаты до даты выхода остаются в «Сводке» и PDF. После неё человек пропадает из «Группы», «Сводки», топов и риск-радара, а его счёт перестаёт синхронизироваться.</p>
              </form></details>)}
        <ConfirmRemove id={params.id} name={b.profile.name} /></section>
    </>
  );
}
