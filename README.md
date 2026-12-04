# BLUF

Bottom line up front on every MARADMIN. BLUF turns new Marine Corps administrative messages into plain English: who it affects, what to do, the deadline, and a 30-second formation brief.

**Unofficial.** Not affiliated with or endorsed by the U.S. Marine Corps or the Department of Defense. Always read the original message on [marines.mil](https://www.marines.mil/News/Messages/MARADMINS/).

## Status

Draft v0.1: a static site with 6 hand-written summaries of real MARADMINs.

## Files

- `index.html`: the whole site (HTML, CSS and JS in one file)

## Run locally

Open `index.html` in a browser. Nothing else is needed.

## Deploy

1. Import this repo into Vercel.
2. Framework preset: **Other**. No build command. Output directory: root.
3. Deploy.

## Roadmap

- [ ] Pull new MARADMINs from marines.mil automatically (scheduled job)
- [ ] AI summaries saved to a database
- [ ] Separate page per message, so each one gets its own link and shows up in Google
- [ ] Weekly email or text digest
- [ ] "Report an error" button
- [ ] Logo and custom domain
