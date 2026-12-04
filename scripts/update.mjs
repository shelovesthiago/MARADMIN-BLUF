// BLUF updater: finds new MARADMINs on marines.mil, summarizes them with Claude,
// and adds them to data/maradmins.json. Runs on GitHub Actions (see .github/workflows/update.yml).
// No npm packages needed. Node 20+.

import { readFile, writeFile } from "node:fs/promises";

const DATA = "data/maradmins.json";
const LIST_URL = "https://www.marines.mil/News/Messages/MARADMINS/";
const MODEL = process.env.BLUF_MODEL || "claude-haiku-5-5";
const MAX_NEW = Number(process.env.BLUF_MAX_NEW) || 10; // cap per run to control cost
const KEY = process.env.ANTHROPIC_API_KEY;
const CATS = ["Career", "Boards", "Pay", "Education", "Training", "PCS", "Uniforms", "Admin", "Family", "Medical", "Other"];
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

if (!KEY) { console.error("Missing ANTHROPIC_API_KEY"); process.exit(1); }

async function get(url) {
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept": "text/html" } });
  if (!r.ok) throw new Error(`${r.status} ${r.statusText} for ${url}`);
  return r.text();
}

const decode = s => s
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#39;|&#x27;|&rsquo;|&lsquo;/g, "'").replace(/&ldquo;|&rdquo;/g, '"')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));

const toText = html => decode(html
  .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
  .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, "\n")
  .replace(/<[^>]+>/g, " "))
  .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();

// Pull message links from the list page, newest first.
function findLinks(html) {
  const re = /href="((?:https:\/\/www\.marines\.mil)?\/News\/Messages\/Messages-Display\/Article\/\d+\/[^"#?]+)"/gi;
  const seen = new Set(), out = [];
  for (const m of html.matchAll(re)) {
    const url = m[1].startsWith("http") ? m[1] : "https://www.marines.mil" + m[1];
    if (!seen.has(url)) { seen.add(url); out.push(url); }
  }
  return out;
}

// Number, date, title and body text from one message page.
function parseMessage(html, url) {
  const text = toText(html);
  const num = (text.match(/MARADMINS?\s*Number:\s*(\d{3}\/\d{2})/i) || text.match(/MARADMIN\s+(\d{3}\/\d{2})/i) || [])[1];
  const ds = (text.match(/Date Signed:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i) || []);
  const date = ds[3] ? `${ds[3]}-${ds[1].padStart(2, "0")}-${ds[2].padStart(2, "0")}` : null;
  const title = toText((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || html.match(/<title>([\s\S]*?)<\/title>/i) || ["", ""])[1]);
  const start = text.search(/Date Signed:/i);
  const body = (start >= 0 ? text.slice(start) : text).slice(0, 20000);
  return { num, date, title, body, url };
}

const PROMPT = msg => `You turn U.S. Marine Corps MARADMIN messages into plain English for junior Marines.
Read the message and reply with ONLY a JSON object, no other text, with these fields:

"t": short readable title in sentence case (not all caps), max 90 characters
"cat": one of ${JSON.stringify(CATS)}
"sum": bottom line in 1-2 plain sentences, under 45 words
"who": who it affects, one sentence
"act": what they need to do, one sentence. If nothing, say "Nothing required. This is for your information."
"action": true if any Marine must do something, otherwise false
"dl": the main deadline as "YYYY-MM-DD" if the message gives a specific date, otherwise null
"dlText": if dl is null, a 2-4 word deadline label (e.g. "None", "Within 24 months", "Once each fiscal year"); if dl is set, ""
"dlSub": a few words of context for the deadline (e.g. "Required active duty personnel"), or ""
"pts": 3-6 key points, each one plain sentence, with exact numbers, forms and dates from the message
"brief": a 30-45 second script an NCO reads at formation. Plain spoken English, no jargon without explanation.

Rules: Only use facts in the message. Never guess dates, amounts or eligibility. Spell out acronyms the first time if a junior Marine might not know them.

MARADMIN ${msg.num}, signed ${msg.date}, titled "${msg.title}":

${msg.body}`;

async function summarize(msg) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, max_tokens: 2000, messages: [{ role: "user", content: PROMPT(msg) }] })
  });
  if (!r.ok) throw new Error(`Claude API ${r.status}: ${await r.text()}`);
  const j = await r.json();
  const raw = j.content.map(c => c.text || "").join("").replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
  const s = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
  if (!CATS.includes(s.cat)) s.cat = "Other";
  if (s.dl && !/^\d{4}-\d{2}-\d{2}$/.test(s.dl)) s.dl = null;
  return s;
}

const data = JSON.parse(await readFile(DATA, "utf8"));
const have = new Set(data.map(m => m.n));
const haveUrls = new Set(data.map(m => m.url));

const links = findLinks(await get(LIST_URL)).filter(u => !haveUrls.has(u)).slice(0, 25);
console.log(`Found ${links.length} links not yet in the data`);

const ACR = /\b(fy\d*|usmc|dod|don|mos|pmos|pme|pcs|ta|cac|srb|ipac|hqmc|smcr|irr|ird|sncos?|ncos?|ito|cgip|mctims|deers|ipece|cbrn)\b/gi;
const niceTitle = t => t.toLowerCase().replace(/^\s*\w/, c => c.toUpperCase()).replace(ACR, w => w.toUpperCase());

// 1. Retry messages whose summary failed on an earlier run.
let added = 0, fixed = 0;
for (const m of data.filter(m => m.pending)) {
  if (added + fixed >= MAX_NEW) break;
  try {
    const msg = parseMessage(await get(m.url), m.url);
    const s = await summarize(msg);
    delete m.pending;
    Object.assign(m, s);
    fixed++;
    console.log(`Summarized pending ${m.n}: ${s.t}`);
  } catch (e) {
    console.error(`Still pending ${m.n}: ${e.message}`);
  }
}

// 2. New messages. If the summary fails, save it as "Summary coming" and retry next run.
for (const url of links) {
  if (added + fixed >= MAX_NEW) break;
  let msg;
  try {
    msg = parseMessage(await get(url), url);
  } catch (e) {
    console.error(`Could not load ${url}: ${e.message}`);
    continue;
  }
  if (!msg.num || !msg.date) { console.log(`Skip (could not read number/date): ${url}`); continue; }
  if (have.has(msg.num)) continue;
  const base = { id: "m-" + msg.num.replace("/", "-"), n: msg.num, date: msg.date, url };
  try {
    const s = await summarize(msg);
    data.push({ ...base, ...s });
    console.log(`Added ${msg.num}: ${s.t}`);
  } catch (e) {
    data.push({ ...base, t: niceTitle(msg.title || `MARADMIN ${msg.num}`), cat: "Other", pending: true });
    console.error(`Added ${msg.num} as pending (summary failed): ${e.message}`);
  }
  have.add(msg.num); added++;
}

data.sort((a, b) => b.date.localeCompare(a.date) || parseInt(b.n) - parseInt(a.n));
await writeFile(DATA, JSON.stringify(data, null, 2) + "\n");
console.log(`Done. ${added} new, ${fixed} pending summaries filled in.`);
