// Usage: bun research/read.ts <url>
import ZAI from "z-ai-web-dev-sdk";
const url = process.argv[2];
if (!url) {
  console.error("usage: bun research/read.ts <url>");
  process.exit(1);
}
const zai = await ZAI.create();
const page = (await zai.functions.invoke("page_reader", { url })) as {
  data?: { html?: string; title?: string };
};
const html = page.data?.html ?? "";
const title = page.data?.title ?? "";
// crude text extraction
const text = html
  .replace(/<script[\s\S]*?<\/script>/gi, " ")
  .replace(/<style[\s\S]*?<\/style>/gi, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ")
  .replace(/&mdash;/g, "—")
  .replace(/&ndash;/g, "–")
  .replace(/&laquo;/g, "«")
  .replace(/&raquo;/g, "»")
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/&amp;/g, "&")
  .replace(/\s+/g, " ")
  .trim();
console.log("TITLE:", title);
console.log(text.slice(0, 6000));
