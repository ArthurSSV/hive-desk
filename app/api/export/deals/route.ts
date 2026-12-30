import { NextResponse, type NextRequest } from "next/server";
import { serviceClient, userClient, hasLeft } from "@/lib/supabase";
import { fetchAll } from "@/lib/fetchAll";
import { buildDealsXlsx } from "@/lib/exportDeals";
import { viewerTz, tzLabel } from "@/lib/tz";
import { PHASE_LABEL } from "@/lib/rules";

export const dynamic = "force-dynamic";

// Скачать сделки счёта в Excel. Трейдер — только свой счёт, админ — любой.
export async function GET(req: NextRequest) {
  const deny = (msg: string, status = 403) => new NextResponse(msg, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
  const { data: { user } } = await userClient().auth.getUser();
  if (!user) return deny("Войдите в кабинет", 401);
  const svc = serviceClient();
  const { data: me } = await svc.from("profiles").select("*").eq("id", user.id).single();
  if (!me) return deny("Нет профиля");
  if (hasLeft(me as any) && (me as any).left_access === "block") return deny("Участие в челлендже завершено");
  const accId = Number(req.nextUrl.searchParams.get("acc"));
  if (!accId) return deny("Не указан счёт", 400);
  const { data: acc } = await svc.from("ctrader_accounts").select("*").eq("id", accId).single();
  if (!acc || (acc.user_id !== user.id && me.role !== "admin")) return deny("Нет доступа к этому счёту");
  const day = (k: string) => { const v = req.nextUrl.searchParams.get(k) || ""; return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; };
  const from = day("from"), to = day("to");

  const [deals, meta, { data: owner }] = await Promise.all([
    fetchAll<any>(() => svc.from("deals").select("deal_id,position_id,symbol,side,lots,price,entry_price,exec_ts,is_close,net_profit").eq("account_id", acc.id).order("exec_ts").order("deal_id")),
    fetchAll<any>(() => svc.from("position_meta").select("position_id,sl,tp").eq("account_id", acc.id).order("position_id")).catch(() => [] as any[]),
    svc.from("profiles").select("name").eq("id", acc.user_id).single(),
  ]);
  const tz = viewerTz();
  const buf = await buildDealsXlsx(deals, meta, {
    name: owner?.name || "Трейдер", login: acc.trader_login || acc.ctid_trader_account_id, phase: PHASE_LABEL[acc.phase as 1] || `Фаза ${acc.phase}`,
    initial: acc.initial_balance != null ? Number(acc.initial_balance) : null, tz, tzLabel: `${tz} (${tzLabel(tz)})`, from, to,
  });
  const stamp = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
  const file = `Сделки_${(owner?.name || "трейдер").replace(/[^\p{L}\p{N}_-]+/gu, "-")}_${acc.trader_login || acc.id}_${stamp}.xlsx`;
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="deals.xlsx"; filename*=UTF-8''${encodeURIComponent(file)}`,
      "cache-control": "no-store",
    },
  });
}
