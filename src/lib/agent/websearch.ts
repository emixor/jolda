/**
 * Обёртка веб-поиска для инструмента web_search агента Жол.
 *
 * SDK живёт ТОЛЬКО на сервере; любая сетевая неудача гасится в null —
 * агент ответит «поиск недоступен», но ход не сломается. Обёртка вынесена
 * отдельным модулем специально: тесты мокают ЕЁ (mock.module), а не SDK,
 * поэтому сетевых вызовов в тестах нет вообще.
 */
import ZAI from "z-ai-web-dev-sdk";

export interface WebSearchResult {
  url: string;
  name: string;
  snippet: string;
  host_name: string;
  rank: number;
  date?: string;
  favicon?: string;
}

export interface WebSearchOutcome {
  results: WebSearchResult[];
  /** Готовый русский текст результатов: «1. Заголовок — домен (дата): сниппет». */
  text: string;
}

/** Вызов SDK без типов functions.invoke — бережно, с null-безопасностью. */
interface SdkFunctions {
  invoke: (name: string, args: Record<string, unknown>) => Promise<unknown>;
}

export async function searchWeb(query: string): Promise<WebSearchOutcome | null> {
  try {
    const zai = await ZAI.create();
    const functions = (zai as unknown as { functions?: SdkFunctions }).functions;
    if (!functions || typeof functions.invoke !== "function") return null;
    const raw = await functions.invoke("web_search", { query, num: 5 });
    if (!Array.isArray(raw)) return null;

    const results: WebSearchResult[] = [];
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const r = item as Partial<WebSearchResult>;
      if (typeof r.url !== "string" || typeof r.name !== "string") continue;
      results.push({
        url: r.url,
        name: r.name,
        snippet: typeof r.snippet === "string" ? r.snippet : "",
        host_name: typeof r.host_name === "string" ? r.host_name : "",
        rank: typeof r.rank === "number" ? r.rank : results.length + 1,
        ...(typeof r.date === "string" ? { date: r.date } : {}),
        ...(typeof r.favicon === "string" ? { favicon: r.favicon } : {}),
      });
    }
    if (results.length === 0) return null;

    const text = results
      .map(
        (r, i) =>
          `${i + 1}. ${r.name} — ${r.host_name}${r.date ? ` (${r.date})` : ""}: ${r.snippet}`,
      )
      .join("\n");
    return { results, text };
  } catch {
    // Сеть отвалилась, SDK закапризничал — демо должно выжить без интернета.
    return null;
  }
}
