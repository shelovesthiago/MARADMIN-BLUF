// BLUF cutting scores: pulls Cpl/Sgt cutting scores from the Manpower "Sergeant and Below Promotions"
// page and saves them to data/cutting-scores.json. No AI, no cost. Runs from the same GitHub Action.
// Node 20+, no packages.

import { readFile, writeFile } from "node:fs/promises";

const URL = "https://www.manpower.marines.mil/Divisions/Manpower-Management/Performance-Branch/Promotion-Section/Enlisted-Promotions/Sergeants-and-Below-Promotions/";
const OUT = "data/cutting-scores.json";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const MONTHS = "JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER";

const decode = s => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));

const r = await fetch(URL, { headers: { "User-Agent": UA, "Accept": "text/html" } });
if (!r.ok) { console.error(`Cutting scores page: ${r.status} ${r.statusText}`); process.exit(0); }
const html = await r.text();
const lines = decode(html
  .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
  .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>|<\/tr>|<\/h\d>|<\/td>/gi, "\n")
  .replace(/<[^>]+>/g, " "))
  .split("\n").map(l => l.replace(/\s+/g, " ").trim()).filter(Boolean);

// Walk the page: a heading that names a month and year starts a new section; "MOS SCORE" rows fill it.
const sections = [];
let cur = null;
for (const line of lines) {
  const head = line.match(new RegExp(`\\b(${MONTHS})\\s+(\\d{4})\\b`, "i"));
  const row = line.match(/^(\d{4})\s+(\d{3,5}|CLOSED)\b/i);
  if (row && cur) {
    cur.rows.push({ mos: row[1], score: /closed/i.test(row[2]) ? "CLOSED" : parseInt(row[2], 10) });
    continue;
  }
  if (head && !row && line.length < 120) {
    const u = line.toUpperCase();
    const grade = /SERGEANT|\bSGT\b/.test(u) ? "Sgt" : /CORPORAL|\bCPL\b/.test(u) ? "Cpl" : null;
    const comp = /SMCR|DRILLING|IRR/.test(u) ? "SMCR/IRR" : /ACTIVE RESERVE|\bAR\b/.test(u) ? "Active Reserve" : "Active duty";
    cur = { title: line, month: `${head[1][0].toUpperCase()}${head[1].slice(1).toLowerCase()} ${head[2]}`, grade, comp, rows: [] };
    sections.push(cur);
  }
}
const found = sections.filter(s => s.rows.length >= 5);
if (!found.length) {
  console.error("No cutting score tables found. The page layout may have changed; check scripts/cutting-scores.mjs.");
  process.exit(0);
}

let old = {};
try { old = JSON.parse(await readFile(OUT, "utf8")); } catch {}
const data = { source: URL, checked: new Date().toISOString().slice(0, 10), sections: found };
const same = JSON.stringify(old.sections) === JSON.stringify(found);
if (same) { console.log("Cutting scores unchanged."); process.exit(0); }
await writeFile(OUT, JSON.stringify(data, null, 2) + "\n");
console.log(`Saved ${found.length} cutting score table(s): ${found.map(s => `${s.month} ${s.comp} ${s.grade || "?"} (${s.rows.length} MOSs)`).join("; ")}`);
