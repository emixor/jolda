/**
 * Общие моки для тестов агента Жол (два файла, один процесс bun test).
 *
 * bun test исполняет файлы последовательно в ОДНОМ процессе, поэтому
 * mock.module здесь вызывается один раз на файл, но обе фабрики читают
 * ОБЩЕЕ мутабельное состояние — порядок импортов не важен, поведение
 * предсказуемо в обоих файлах.
 *
 * chat из @/ai/server подменяется полностью (скрипт-очередь или impl),
 * extractJson остаётся НАСТОЯЩИМ — протокол парсится как в бою.
 * web_search идёт через обёртку @/lib/agent/websearch — SDK не трогаем.
 */
import { mock } from "bun:test";
import { extractJson as realExtractJson } from "@/ai/server";

export interface MockChatMessage {
  role: string;
  content: string;
}

export const chatMock = {
  /** Скрипт ответов: каждый вызов chat снимает следующий элемент; пусто → null. */
  script: [] as (string | null)[],
  /** Все вызовы chat — для ассертов по промптам. */
  calls: [] as MockChatMessage[][],
  /** Полная подмена поведения (перекрывает script). Сбрось в null чтобы вернуть очередь. */
  impl: null as null | ((messages: MockChatMessage[]) => Promise<string | null>),
};

async function mockChat(
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
): Promise<string | null> {
  chatMock.calls.push(messages.map((m) => ({ role: m.role, content: m.content })));
  if (chatMock.impl) return chatMock.impl(chatMock.calls[chatMock.calls.length - 1]);
  return chatMock.script.shift() ?? null;
}

export const webMock = {
  /** Что вернёт обёртка поиска: null — «поиск недоступен». */
  outcome: null as null | {
    results: Array<{
      url: string;
      name: string;
      snippet: string;
      host_name: string;
      rank: number;
      date?: string;
    }>;
    text: string;
  },
};

mock.module("@/ai/server", () => ({
  chat: mockChat,
  extractJson: realExtractJson,
}));

mock.module("@/lib/agent/websearch", () => ({
  searchWeb: async (_query: string) => webMock.outcome,
}));

/** Сброс между тестами: чистая очередь, живой поиск выключен. */
export function resetMocks(): void {
  chatMock.script.length = 0;
  chatMock.calls.length = 0;
  chatMock.impl = null;
  webMock.outcome = null;
}

/** Скрипт ReAct-решений: удобно собирать ход из цепочки JSON. */
export function toolCall(tool: string, args: Record<string, unknown>): string {
  return JSON.stringify({ action: "tool", tool, args });
}

export function replyCall(text: string): string {
  return JSON.stringify({ action: "reply", text });
}
