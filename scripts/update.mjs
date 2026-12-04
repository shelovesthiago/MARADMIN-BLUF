// BLUF updater: finds new MARADMINs on marines.mil, summarizes them with Claude,
// and adds them to data/maradmins.json. Runs on GitHub Actions (see .github/workflows/update.yml).
// No npm packages needed. Node 20+.

import { readFile, writeFile } from "node:fs/promises";

const DATA = "data/maradmins.json";
const LIST_URL = "https://www.marines.mil/News/Messages/MARADMINS/";
const MODEL = process.env.BLUF_MODEL || "claude-haiku-5-5";
const MAX_NEW = Number(process.env.BLUF_MAX_NEW) || 10; // cap per run to control cost
const KEY = process.env.ANTHROPIC_API_KEY;
const CATS = ["Career", "Boards", "Awards", "Pay", "Education", "Training", "PCS", "Uniforms", "Admin", "Family", "Medical", "Other"];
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

// Like toText, but keeps line breaks, blank lines and list indents (for the original message).
const toTextKeep = html => decode(html
  .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
  .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>|<\/h\d>/gi, "\n")
  .replace(/<[^>]+>/g, ""))
  .split("\n")
  .map(l => { const t = l.replace(/\s+$/, ""); if (!t.trim()) return ""; return (/^\s{2,}/.test(t) ? "  " : "") + t.trim().replace(/ {2,}/g, " "); })
  .join("\n").replace(/\n{3,}/g, "\n\n");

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

// The message itself, from the date-time group to "Release authorized by ...//".
function extractOriginal(text) {
  let s = text.search(/\b[RPOZ] \d{6}Z [A-Z]{3} \d{2}\b/);
  if (s < 0) s = text.search(/UNCLASSIFIED\/\//);
  if (s < 0) s = text.search(/MARADMIN \d{3}\/\d{2}/);
  if (s < 0) return "";
  const rest = text.slice(s);
  const end = rest.match(/RELEASE AUTHORIZED BY[\s\S]{0,200}?\/\//i);
  const out = end ? rest.slice(0, end.index + end[0].length) : rest.slice(0, 15000);
  return out.trim().slice(0, 40000);
}

// Number, date, title and body text from one message page.
function parseMessage(html, url) {
  const text = toText(html);
  const num = (text.match(/MARADMINS?\s*Number:\s*(\d{3}\/\d{2})/i) || text.match(/MARADMIN\s+(\d{3}\/\d{2})/i) || [])[1];
  const ds = (text.match(/Date Signed:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i) || []);
  const date = ds[3] ? `${ds[3]}-${ds[1].padStart(2, "0")}-${ds[2].padStart(2, "0")}` : null;
  const title = toText((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || html.match(/<title>([\s\S]*?)<\/title>/i) || ["", ""])[1]);
  const orig = extractOriginal(toTextKeep(html));
  const start = text.search(/Date Signed:/i);
  const body = orig || (start >= 0 ? text.slice(start) : text).slice(0, 20000);
  return { num, date, title, body, orig, url };
}

// Occupational fields, so the AI maps job names to codes the same way every time.
// Check this against the current MOS Manual (NAVMC 1200.1) now and then.
const FIELDS = `01 Personnel and administration
02 Intelligence (incl. geospatial)
03 Infantry
04 Logistics
05 MAGTF plans
06 Communications
08 Field artillery
11 Utilities
13 Engineer, construction, facilities and equipment (incl. bulk fuel 1391, engineer equipment 1341/1345/1349, and 1321)
17 Cyberspace operations
18 Assault amphibious vehicle / armor
21 Ground ordnance maintenance
23 Ammunition (2311) and explosive ordnance disposal (EOD tech 2336, EOD officer 2305)
26 Signals intelligence / ground electronic warfare
27 Linguist
28 Ground electronics maintenance
30 Supply administration and operations
31 Distribution management
33 Food service
34 Financial management
35 Motor transport
44 Legal services
45 Communication strategy and operations (public affairs, combat camera)
55 Music
57 CBRN defense
58 Military police and corrections
59 Electronics maintenance
60, 61, 62 Aircraft maintenance
63, 64 Avionics
65 Aviation ordnance
66 Aviation logistics
68 Meteorology and oceanography
70 Airfield services
72 Air control, air support, antiair warfare, air traffic control
73 Enlisted flight crews / navigation
75 Pilots and naval flight officers`;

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
"ranks": pay grades the message is about (who is eligible, affected or required), from ["E1","E2","E3","E4","E5","E6","E7","E8","E9","W1","W2","W3","W4","W5","O1","O2","O3","O4","O5","O6","O7","O8","O9","O10"], or ["All"].
"mos": 4-digit MOS codes (e.g. "0311", "5711") or 2-digit occupational fields (e.g. "57"), or ["All"].
"tagSure": true only if the message itself clearly limits who it applies to by rank or MOS (or clearly applies to everyone). false if you had to interpret vague wording.
"acr": an object mapping every acronym or abbreviation used in the message to what it stands for, using the message's own definition when it gives one (e.g. {"LPE": "Logistics Plans and Engineering", "SOA": "Summary of Action"}). Skip ones you can't define with confidence.
"brief": a 30-45 second script an NCO reads at formation. Plain spoken English, no jargon without explanation.

Rules for "ranks" and "mos":
- Default to ["All"]. Only narrow when the message explicitly limits by rank, grade, MOS or job field.
- Tag who the message is about (eligible, affected or required), not the staff who process it (S-1, IPAC, commands).
- When a job field is named in words, use the field codes below. Use a 4-digit MOS only when the message names it or the field list gives it for that exact job. Never add MOSs the message doesn't cover.
- Rank words: NCO = E4-E5, SNCO = E6-E9, "junior Marines" or "E-3 and below" = E1-E3, warrant officers = W1-W5, company grade = O1-O3, field grade = O4-O6, general officers = O7-O10. "Total Force", "active and reserve" or "all Marines" means ["All"].
- If you're not sure, use ["All"] and set "tagSure" to false. Hiding a message from someone it applies to is worse than showing it to someone it doesn't.

Occupational fields:
${FIELDS}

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
  if (!Array.isArray(s.ranks) || !s.ranks.length) s.ranks = ["All"];
  if (!Array.isArray(s.mos) || !s.mos.length) s.mos = ["All"];
  s.mos = s.mos.map(String).filter(x => x === "All" || /^\d{2}(\d{2})?$/.test(x));
  if (!s.mos.length) s.mos = ["All"];
  if (s.ranks.includes("All")) s.ranks = ["All"];
  if (s.mos.includes("All")) s.mos = ["All"];
  s.tagSure = s.tagSure !== false;
  if (!s.acr || typeof s.acr !== "object" || Array.isArray(s.acr)) s.acr = {};
  for (const [k, v] of Object.entries(s.acr)) if (!/^[A-Z][A-Z0-9&/]{1,9}$/.test(k) || typeof v !== "string" || v.length > 90) delete s.acr[k];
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
    Object.assign(m, s, msg.orig ? { orig: msg.orig } : {});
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
  const base = { id: "m-" + msg.num.replace("/", "-"), n: msg.num, date: msg.date, url, ...(msg.orig ? { orig: msg.orig } : {}) };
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

// 3. Fill in the original text for older messages that don't have it yet (no AI, no cost).
let backfilled = 0;
for (const m of data.filter(m => !m.orig && m.url && m.url.includes("/Article/")).slice(0, 20)) {
  try {
    const msg = parseMessage(await get(m.url), m.url);
    if (msg.orig) { m.orig = msg.orig; backfilled++; }
  } catch (e) {
    console.error(`Could not backfill ${m.n}: ${e.message}`);
  }
}
if (backfilled) console.log(`Added original text to ${backfilled} older message(s).`);

data.sort((a, b) => b.date.localeCompare(a.date) || parseInt(b.n) - parseInt(a.n));
await writeFile(DATA, JSON.stringify(data, null, 2) + "\n");
console.log(`Done. ${added} new, ${fixed} pending summaries filled in.`);
