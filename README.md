# BLUF

Bottom line up front on every MARADMIN. BLUF turns new Marine Corps administrative messages into plain English: who it affects, what to do, the deadline, and a 30-second formation brief.

**Unofficial.** Not affiliated with or endorsed by the U.S. Marine Corps or the Department of Defense. Always read the original message on [marines.mil](https://www.marines.mil/News/Messages/MARADMINS/).

## How it works

1. Every 6 hours, a GitHub Action runs `scripts/update.mjs`.
2. The script checks the marines.mil MARADMIN list for messages that aren't in `data/maradmins.json` yet.
3. Each new message goes to Claude, which writes the plain-English summary.
4. The script saves the result to `data/maradmins.json` and commits it. Vercel sees the commit and redeploys the site.

## Files

- `index.html`: the site. It loads its messages from `data/maradmins.json`.
- `data/maradmins.json`: every summarized message
- `data/acronyms.json`: the acronym glossary for tap/hover definitions (edit freely)
- `data/cutting-scores.json`: Cpl/Sgt cutting scores, filled in by `scripts/cutting-scores.mjs`
- `data/volunteer.json`: volunteer listings by duty station (edit by hand)
- `scripts/update.mjs`: the MARADMIN updater (no npm packages needed)
- `scripts/cutting-scores.mjs`: pulls cutting scores from the Manpower promotions page
- `.github/workflows/update.yml`: the 6-hour schedule
- `vercel.json`: makes short links like `/585-26` open that message
- Icons: `favicon.ico`, `favicon.svg`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `site.webmanifest`

## Setup

1. Get a Claude API key at console.anthropic.com and add a few dollars of credit.
2. In this repo, go to **Settings → Secrets and variables → Actions → New repository secret**.
   - Name: `ANTHROPIC_API_KEY`
   - Value: your key
3. Go to the **Actions** tab, open **Update MARADMINs**, and click **Run workflow** to test it.

## Settings (optional repository variables)

- `BLUF_MAX_NEW`: the most new messages to summarize per run (default 10)
- `BLUF_MODEL`: the Claude model to use (default `claude-haiku-5-5`)

## Run locally

The page loads its data with `fetch`, which doesn't work when you double-click the file. Run `npx serve .` and open the link it prints.
