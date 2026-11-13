// Usage: bun research/search.ts "query" [num] [recencyDays]
// Small helper to run web searches via z-ai-web-dev-sdk and print structured results.
import ZAI from "z-ai-web-dev-sdk";

const query = process.argv[2] ?? "";
const num = Number(process.argv[3] ?? 8);
const recency = process.argv[4] ? Number(process.argv[4]) : undefined;

if (!query) {
  console.error("usage: bun research/search.ts <query> [num] [recencyDays]");
  process.exit(1);
}

const zai = await ZAI.create();
const results = (await zai.functions.invoke("web_search", {
  query,
  num,
  ...(recency ? { recency_days: recency } : {}),
})) as Array<{
  url: string;
  name: string;
  snippet: string;
  host_name: string;
  date: string;
}>;

console.log(`\n=== QUERY: ${query} (${results.length} results) ===`);
for (const r of results) {
  console.log(`[${r.date ?? "-"}] ${r.host_name} :: ${r.name}`);
  console.log(`   ${r.snippet?.replace(/\s+/g, " ").slice(0, 400)}`);
  console.log(`   ${r.url}`);
}
