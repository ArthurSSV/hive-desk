/** Supabase отдаёт не больше 1000 строк за запрос — забираем страницами.
 *  В запросе нужен устойчивый порядок (по уникальному полю в конце), иначе страницы могут пересечься. */
export async function fetchAll<T = any>(build: () => any, page = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += page) {
    const { data, error } = await build().range(from, from + page - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < page) return out;
  }
}
