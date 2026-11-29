# PLL Office for Windows and Mac

The Windows app of PLL Office. It opens the live PLL Office in its own window: same sign-in, same screens, and every
change made on the server shows up at once. Nothing has to be reinstalled for PLL Office updates.

What the app adds on top of the browser:

| Feature | How it works |
|---|---|
| WhatsApp inside | WhatsApp page shows WhatsApp Web inside PLL Office. Add more numbers with **Add number**; each stays signed in on this computer. Unread counts show in the menu and on the taskbar. `wa.me` links (abandoned carts, customers) open the chat inside. |
| Silent printing | Settings → **This computer**: pick the 4 x 6 label printer and the A4 printer. Ship Desk labels then print straight away, no print window. |
| Report PDFs | Books (P&L, Balance Sheet, Trial Balance, Journal) → **Print / PDF** saves a clean A4 PDF in Documents\PLL Reports\<month> and opens it. |
| Sticker printer | Bluetooth works in the app. The first time, a small window lists printers; the choice is remembered. |
| Tray | The X button hides the app to the tray (can be switched off). Right-click the tray icon to quit. |
| Start with Windows | Settings → This computer, or the tray menu. Starts hidden in the tray. |
| Notifications | Team Chat, reminders, new mail, new tickets and new devices pop up as Windows notifications when the app is in the background. The taskbar icon shows a red count and flashes. |
| No internet | A clear page that reconnects by itself. |
| Updates | The app checks GitHub Releases every 4 hours, downloads in the background and installs when it is quit. |
| Keys | F5 reload · Ctrl + / Ctrl − zoom · Ctrl 0 normal · F11 full screen |

Sign-in pages of Google and Zoho (Connections → Allow) open in the normal browser: they do not allow apps. The
connection is saved on the server, so it works in the app too.

## Build the EXE (GitHub, nothing to install on your PC)

1. Make a **public** GitHub repository `Pixelledlights110/pll-office-desktop` and upload everything in this folder
   (including `.github`). Public is needed so installed apps can download updates without a password. There are no
   keys in this code.
2. Actions → **Build PLL Office EXE** → Run workflow. In about 6–8 minutes the release has
   `PLL-Office-Setup-1.0.0.exe`.
3. Install it on each PC (Windows may say "unknown publisher": More info → Run anyway, because the EXE is not
   code-signed).

Next version: change `"version"` in `package.json` (e.g. 1.0.1) and run the workflow again. Every installed app
updates itself.

## Mac

The same workflow builds `PLL-Office-<version>-Mac.dmg` (one file for Intel and Apple-chip Macs). It is not signed
with an Apple account, so the first time: open the .dmg, drag PLL Office to Applications, then in Applications
**right-click PLL Office → Open → Open**. After that it opens normally. The screens update by themselves from the
server. From 1.4.0 the Mac app also updates itself: it checks GitHub every hour, downloads `PLL-Office-<version>-Mac.zip`
in the background, and swaps the app when you press Restart (Settings → This computer) or quit it. The old app is moved
to the temp folder, not deleted. The app is ad-hoc signed (no Apple account), so the first install still needs Open Anyway.

## Change the server address

Settings → This computer → Server address (Admin only). Default:
`https://pll-office-test.pixelledlights.workers.dev/`. For a test run: `PLL Office.exe --url=https://...`.

## Run from code (developers)

```
npm install
npm start
```
