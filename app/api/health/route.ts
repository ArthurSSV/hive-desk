// Проверка Render: сервер жив. Без базы и без сессии — мгновенный ответ, ничего не копится.
export const dynamic = "force-dynamic";
export function GET() {
  return new Response("ok", { headers: { "cache-control": "no-store" } });
}
