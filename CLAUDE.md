# PLL Office Desktop — notes for Claude

This repo is only the **Windows / Mac desktop shell** (Electron) of PLL Office: printers, bills folder, PDF reports,
WhatsApp inside the app, side browser, updates. It loads the live site **https://office.pixelledlights.net**.

**Almost all of PLL Office is in the main repo `Pixelledlights110/pll-office`** (Cloudflare Worker + web UI +
Ship Desk). Read that repo's `CLAUDE.md` first — it has the owner's rules (Hinglish chat, English product text,
no data deletion, no APK/EXE builds unless he says so, never read the live database) and how everything works.
If a bug is on a screen (Sales, Ship Desk, Books, …), fix it in `pll-office`, not here: the desktop app picks up web
fixes without a new EXE.

Change this repo only for things the web cannot do (printing, files, WhatsApp window, tray, updates).
**Don't build or release a new EXE / DMG until the owner says so.**

- `main.js`: windows, WhatsApp views, printing (`bill`, `report`, labels), bills folder, updates.
- `preload.js`: the `pllDesktop` API the web app calls.
- `pages/`: local pages (setup, offline).
