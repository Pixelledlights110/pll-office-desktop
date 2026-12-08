// PLL Office for Windows.
// One window shows PLL Office. Its screens are built into the app (ui/); only the data comes from the server.
// The desktop app adds what a browser cannot do well:
//   - WhatsApp Web inside the app, one or more numbers, each with its own sign-in (kept between starts)
//   - silent printing: 4x6 labels and A4 pages go straight to the printer picked in Settings → This computer
//   - Bluetooth sticker printer chooser (remembers the last printer)
//   - tray icon, start with Windows, Windows notifications, taskbar badge and flash
//   - automatic updates of the desktop app itself
const { app, BrowserWindow, WebContentsView, ipcMain, Tray, Menu, nativeImage, shell, Notification, session, nativeTheme, screen, protocol, net, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');

const DEFAULT_URL = 'https://office.pixelledlights.net/';
const OLD_URL = 'https://pll-office-test.pixelledlights.workers.dev/';
const ICON = path.join(__dirname, 'build', 'icon.png');
const TRAY_ICON = path.join(__dirname, 'build', 'tray.png');
const WA_URL = 'https://web.whatsapp.com/';
// 1.6.0: besides WhatsApp numbers, any website can sit on the My WhatsApp bar (AiSensy, a courier panel…) with its own sign-in
const waAcc = id => cfg.wa.find(x => x.id === id);
const isSite = id => !!waAcc(id)?.url;
const homeOf = id => waAcc(id)?.url || WA_URL;
const waOnly = () => cfg.wa.filter(a => !a.url);

// ---------- speed ----------
app.commandLine.appendSwitch('disable-renderer-backgrounding');      // timers and chat reminders keep running in the tray
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.setAppUserModelId('com.pixelledlights.office');                   // Windows notifications show "PLL Office"

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

// ---------- settings of this computer (userData/config.json) ----------
const CFG_FILE = () => path.join(app.getPath('userData'), 'config.json');
const DEFAULTS = { url: DEFAULT_URL, printers: { label: '', a4: '', a5: '' }, billDir: '', closeToTray: true, zoom: 1, bounds: null, maximized: true, wa: [{ id: 'wa1', name: 'WhatsApp' }], btLast: '', trayTipShown: false };
let cfg = { ...DEFAULTS };
function loadCfg() { try { cfg = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(CFG_FILE(), 'utf8')) }; } catch { cfg = { ...DEFAULTS }; } }
let saveT = null;
function saveCfg() { clearTimeout(saveT); saveT = setTimeout(() => { try { fs.writeFileSync(CFG_FILE(), JSON.stringify(cfg, null, 2)); } catch {} }, 300); }
const argUrl = (process.argv.find(a => a.startsWith('--url=')) || '').slice(6);
const appUrl = () => argUrl || (cfg.url && cfg.url !== OLD_URL ? cfg.url : DEFAULT_URL);   // the old test address moves to the office domain
const appOrigin = () => { try { return new URL(appUrl()).origin; } catch { return new URL(DEFAULT_URL).origin; } };
const isApp = u => { try { return new URL(u).origin === appOrigin(); } catch { return false; } };
// Sign-in pages of Google etc. refuse embedded apps: they open in the normal browser (the connection is saved on the server).
const isWa = u => /^https:\/\/(web\.)?whatsapp\.com\//.test(u) || /^https:\/\/wa\.me\//.test(u) || /^https:\/\/api\.whatsapp\.com\//.test(u);

let win = null, tray = null, quitting = false, offline = false;

// ---------- screens built into the app ----------
// Every PLL Office screen (page, styles, scripts) is inside the app (ui/), so it opens at once and does not wait
// for the server. Only the data (bills, stock, chat…) comes from the server. When the server has a newer version,
// the app downloads the new screens in the background into its own folder and uses them from the next reload;
// until then it shows the server's screens, so screens and server always match.
const UI_FILES = { '/': 'index.html', '/index.html': 'index.html', '/app.css': 'app.css', '/app.js': 'app.js', '/m/shipdesk.js': 'm-shipdesk.js', '/m/costing.js': 'm-costing.js' };
const UI_TYPE = f => (f.endsWith('.html') ? 'text/html' : f.endsWith('.css') ? 'text/css' : 'text/javascript') + '; charset=utf-8';
const UI = { dir: null, version: '', stale: false, busy: false };
const verNum = v => String(v || '0').split('.').reduce((a, n) => a * 1000 + (Number(n) || 0), 0);
const uiRead = d => { try { const v = fs.readFileSync(path.join(d, 'version.txt'), 'utf8').trim(); return v && [...new Set(Object.values(UI_FILES))].every(f => fs.statSync(path.join(d, f)).size > 500) ? v : ''; } catch { return ''; } };
function uiPick() {
  const built = path.join(__dirname, 'ui'), got = path.join(app.getPath('userData'), 'ui');
  const a = uiRead(built), b = uiRead(got);
  if (!a && !b) { UI.dir = null; UI.version = ''; return; }
  if (verNum(b) > verNum(a)) { UI.dir = got; UI.version = b; } else { UI.dir = built; UI.version = a; }
}
async function uiCheck() {
  if (UI.busy || (argUrl && !process.env.PLL_UI_FORCE)) return; UI.busy = true; UI.at = Date.now();
  try {
    const origin = appOrigin(), get = p => net.fetch(origin + p, { bypassCustomProtocolHandlers: true, cache: 'no-store' });
    const v = (await (await get('/api/health')).json()).version;
    if (!v || v === UI.version) { UI.stale = false; return; }
    uiPick(); if (v === UI.version) { UI.stale = false; return; }
    UI.stale = true;                                  // screens older (or newer) than the server: use the server's until ours match
    const tmp = path.join(app.getPath('userData'), 'ui-new'), dst = path.join(app.getPath('userData'), 'ui');
    fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
    for (const [p, f] of Object.entries(UI_FILES)) {
      if (p === '/index.html') continue;
      const r = await get(p); if (!r.ok) throw new Error(p);
      fs.writeFileSync(path.join(tmp, f), Buffer.from(await r.arrayBuffer()));
    }
    if ((await (await get('/api/health')).json()).version !== v) return;   // the server changed while downloading: next round
    fs.writeFileSync(path.join(tmp, 'version.txt'), v);
    fs.rmSync(dst, { recursive: true, force: true }); fs.renameSync(tmp, dst);
    if (uiRead(dst) === v) { UI.dir = dst; UI.version = v; UI.stale = false; }
  } catch { /* no internet: the screens we have are used */ } finally { UI.busy = false; }
}
function uiServe() {
  uiPick();
  if (argUrl && !process.env.PLL_UI_FORCE) return;      // --url= (testing): always the server's screens
  const scheme = new URL(appUrl()).protocol.replace(':', '');
  protocol.handle(scheme, async req => {
    try {
      const u = new URL(req.url), f = req.method === 'GET' && u.origin === appOrigin() && UI_FILES[u.pathname];
      // opening or reloading the app: a quick look (at most 1.2 s) whether the server moved on, so a reload always lands on matching screens
      if (f === 'index.html' && Date.now() - (UI.at || 0) > 15e3) await Promise.race([uiCheck(), new Promise(r => setTimeout(r, 1200))]);
      if (f && UI.dir && !UI.stale) {
        if (f) return new Response(fs.readFileSync(path.join(UI.dir, f)), { headers: { 'Content-Type': UI_TYPE(f), 'Cache-Control': 'no-store', 'X-PLL-UI': 'app ' + UI.version } });
      }
    } catch { /* fall through to the server */ }
    return net.fetch(req, { bypassCustomProtocolHandlers: true });
  });
  uiCheck(); setInterval(uiCheck, 3 * 60e3);
}

// ---------- keyboard shortcuts + right-click copy/paste ----------
// A hidden Edit menu gives Ctrl+C / V / X / Z / Y / A to every page and to WhatsApp. Right-click shows the same.
Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'Edit', submenu: [
  { role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' }, { role: 'selectAll' } ] },
  { label: 'View', submenu: [{ role: 'reload' }, { role: 'zoomIn' }, { role: 'zoomIn', accelerator: 'CmdOrCtrl+=', visible: false }, { role: 'zoomOut' }, { role: 'resetZoom' }, { role: 'togglefullscreen' }] }]));
function editMenu(wc) {
  wc.on('context-menu', (_e, p) => {
    const t = [];
    if (p.misspelledWord) { p.dictionarySuggestions.slice(0, 4).forEach(w => t.push({ label: w, click: () => wc.replaceMisspelling(w) })); if (t.length) t.push({ type: 'separator' }); }
    if (p.isEditable) t.push({ role: 'undo', enabled: p.editFlags.canUndo }, { role: 'redo', enabled: p.editFlags.canRedo }, { type: 'separator' }, { role: 'cut', enabled: p.editFlags.canCut });
    if (p.isEditable || p.selectionText) t.push({ role: 'copy', enabled: p.editFlags.canCopy });
    if (p.isEditable) t.push({ role: 'paste', enabled: p.editFlags.canPaste }, { role: 'selectAll' });
    if (p.linkURL) t.push({ type: 'separator' }, { label: 'Copy link', click: () => require('electron').clipboard.writeText(p.linkURL) });
    if (p.mediaType === 'image' && p.srcURL) t.push({ label: 'Copy image', click: () => wc.copyImageAt(p.x, p.y) });
    if (t.length) Menu.buildFromTemplate(t).popup();
  });
}

// ---------- main window ----------
function createWindow() {
  const wa = screen.getPrimaryDisplay().workArea;
  const b = cfg.bounds && cfg.bounds.width > 400 ? cfg.bounds : { width: Math.min(1440, wa.width), height: Math.min(900, wa.height) };
  win = new BrowserWindow({
    ...b, minWidth: 1000, minHeight: 620, show: false, title: 'PLL Office', icon: ICON,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b1220' : '#f5f7fb', autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false,
      spellcheck: false, backgroundThrottling: false, v8CacheOptions: 'bypassHeatCheck',
    },
  });
  win.setMenuBarVisibility(false);   // the menu stays (hidden) so Ctrl+C, V, X, Z, Y and A work everywhere
  editMenu(win.webContents);
  if (cfg.maximized) win.maximize();
  win.once('ready-to-show', () => { if (!process.argv.includes('--hidden')) win.show(); });
  const wc = win.webContents;
  wc.setUserAgent(OWN_UA);
  wc.setZoomFactor(cfg.zoom || 1);
  wc.loadURL(appUrl());

  // links: PLL Office pages stay here, WhatsApp opens inside, everything else in the normal browser
  wc.setWindowOpenHandler(({ url }) => {
    if (isWa(url)) { openWaFromLink(url); return { action: 'deny' }; }
    if (isApp(url)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: ICON, webPreferences: { sandbox: true, contextIsolation: true } } };
    if (/^https?:|^mailto:|^tel:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (isApp(url) || url.startsWith('file:')) return;
    e.preventDefault();
    if (isWa(url)) openWaFromLink(url); else shell.openExternal(url);
  });
  // no internet / server down: friendly page that retries by itself
  wc.on('did-fail-load', (_e, code, _d, url, isMain) => {
    if (!isMain || code === -3 || !isApp(url)) return;
    offline = true; sideHide();
    wc.loadFile(path.join(__dirname, 'pages', 'offline.html'), { query: { u: appUrl() } });
  });
  wc.on('did-finish-load', () => { if (isApp(wc.getURL())) offline = false; layoutBoth(); });

  // keys: F5 / Ctrl+R reload, Ctrl + / - / 0 zoom, Ctrl+Shift+I tools, F11 full screen
  wc.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    const k = i.key.toLowerCase(), ctrl = i.control || i.meta;
    if (k === 'f5' || (ctrl && k === 'r')) { e.preventDefault(); wc.reload(); }
    else if (ctrl && (k === '=' || k === '+')) { e.preventDefault(); setZoom((cfg.zoom || 1) + 0.1); }
    else if (ctrl && k === '-') { e.preventDefault(); setZoom((cfg.zoom || 1) - 0.1); }
    else if (ctrl && k === '0') { e.preventDefault(); setZoom(1); }
    else if (ctrl && i.shift && k === 'i') { e.preventDefault(); wc.toggleDevTools(); }
    else if (k === 'f11') { e.preventDefault(); win.setFullScreen(!win.isFullScreen()); }
  });

  // Bluetooth sticker printer: our own small chooser; the last printer is picked by itself when it shows up
  wc.on('select-bluetooth-device', (e, devices, cb) => { e.preventDefault(); btSelect(devices, cb); });

  const keepBounds = () => { if (!win.isMaximized() && !win.isMinimized() && !win.isFullScreen()) cfg.bounds = win.getBounds(); cfg.maximized = win.isMaximized(); saveCfg(); };
  win.on('resize', () => { keepBounds(); layoutBoth(); });
  win.on('move', keepBounds);
  win.on('maximize', () => { keepBounds(); layoutBoth(); });
  win.on('unmaximize', () => { keepBounds(); layoutBoth(); });
  win.on('focus', () => { if (!win.isDestroyed()) win.flashFrame(false); });
  win.on('close', e => {
    if (quitting || !cfg.closeToTray) return;
    e.preventDefault(); win.hide();
    if (!cfg.trayTipShown) { cfg.trayTipShown = true; saveCfg(); notify({ title: 'PLL Office is still running', body: 'Messages and reminders keep coming. Right-click the tray icon and choose Quit to close it fully.' }); }
  });
}
function showWin() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
function setZoom(z) { cfg.zoom = Math.min(2, Math.max(0.6, Math.round(z * 10) / 10)); win.webContents.setZoomFactor(cfg.zoom); saveCfg(); layoutBoth(); }
const send = (ch, ...a) => { if (win && !win.isDestroyed()) win.webContents.send(ch, ...a); };

// ---------- WhatsApp inside (one view per number, each with its own saved sign-in) ----------
const WA = new Map();            // id -> { view, unread }
let waShown = null, waRect = null;
// WhatsApp asks to "update Chrome" when the version looks old. Look like the current Chrome:
// Chrome ships a new major every 4 weeks (131 came out on 12 Nov 2024).
// Look exactly like the Google Chrome this app is built on: same version in the UA text, in the request headers
// and in the page (navigator.userAgentData). A half-matching identity is what makes WhatsApp show "update Chrome".
const CHROME_FULL = process.versions.chrome || '140.0.0.0', CHROME_MAJOR = CHROME_FULL.split('.')[0];
const chromeUA = () => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`;
const UA_META = {
  brands: [{ brand: 'Google Chrome', version: CHROME_MAJOR }, { brand: 'Chromium', version: CHROME_MAJOR }, { brand: 'Not_A Brand', version: '24' }],
  fullVersionList: [{ brand: 'Google Chrome', version: CHROME_FULL }, { brand: 'Chromium', version: CHROME_FULL }, { brand: 'Not_A Brand', version: '24.0.0.0' }],
  platform: 'Windows', platformVersion: '15.0.0', architecture: 'x86', model: '', mobile: false, bitness: '64', wow64: false,
};
const OWN_UA = app.userAgentFallback;
app.userAgentFallback = chromeUA();      // every worker and background request looks like Chrome too
function asChrome(wc) {
  try { if (!wc.debugger.isAttached()) wc.debugger.attach('1.3'); // WhatsApp's offline helper (service worker) is what keeps showing the saved "update Chrome" page: switch it off for this view
    wc.debugger.sendCommand('Page.enable').catch(() => {});
    wc.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `try { if (navigator.serviceWorker) { navigator.serviceWorker.getRegistrations().then(l => l.forEach(r => r.unregister())).catch(() => {}); navigator.serviceWorker.register = () => Promise.reject(new Error('off')); } } catch (e) {}` }).catch(() => {});
    wc.debugger.sendCommand('Emulation.setUserAgentOverride', { userAgent: chromeUA(), acceptLanguage: 'en-IN,en', platform: 'Win32', userAgentMetadata: UA_META }).catch(() => {}); } catch { /* the UA text alone still applies */ }
}
// the "update Chrome" page can stay saved by WhatsApp's own offline cache: clear only that cache (the sign-in stays) and load again
async function waFresh(ses, wc, id) { if (id && isSite(id)) { if (!wc.isDestroyed()) wc.loadURL(homeOf(id)); return; } try { await ses.clearStorageData({ storages: ['serviceworkers', 'cachestorage'] }); await ses.clearCache(); } catch {} if (!wc.isDestroyed()) wc.loadURL(WA_URL); }
// 1.5.0 (owner, 3 Dec 2026): a WhatsApp call to a number in the app is declined at once (switch per number: "Decline calls",
// on by default). WhatsApp's call screen has a Decline button; it is pressed as soon as it shows. Nothing is sent to the caller.
const NO_CALLS_JS = `(() => {
  if (window.__pllCalls) return; window.__pllCalls = true;
  // only a button inside a small call box ("Incoming voice call", "is calling…"), never one in a chat or a big panel
  const isCall = el => { for (let p = el.parentElement, i = 0; p && i < 6 && p !== document.body; p = p.parentElement, i++) { const t = ((p.getAttribute && (p.getAttribute('aria-label') || '')) + ' ' + (p.innerText || '')); if (t.length > 400) return false; if (/(voice|video) call|incoming call|is calling|calling\\u2026|calling\\.\\.\\./i.test(t)) return true; } return false; };
  const look = () => {
    if (!window.__pllNoCalls) return;
    const btns = [...document.querySelectorAll('button,[role="button"],span[data-icon],div[aria-label]')].filter(b => {
      const t = ((b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || '') + ' ' + (b.getAttribute('data-icon') || '') + ' ' + (b.innerText || '')).trim();
      return /^(decline|reject)$/i.test((b.getAttribute('aria-label') || b.innerText || '').trim()) || /call-?(decline|reject)|decline-?call|reject-?call/i.test(t);
    });
    for (const b of btns) { const btn = b.closest('button,[role="button"]') || b; if (!isCall(btn) || btn.__pllDone) continue; btn.__pllDone = true;
      let who = ''; for (let p = btn, i = 0; p && i < 8 && !who; p = p.parentElement, i++) { const m = (p.innerText || '').split('\\n').map(x => x.trim()).filter(x => x && !/call|decline|accept|reject|whatsapp/i.test(x)); if (m.length) who = m[0].slice(0, 60); }
      btn.click(); console.log('PLL_CALL_DECLINED:' + who); }
  };
  new MutationObserver(() => { clearTimeout(window.__pllT); window.__pllT = setTimeout(look, 150); }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(look, 2000);
})()`;
const setNoCalls = (wc, on) => { if (wc && !wc.isDestroyed()) wc.executeJavaScript(`window.__pllNoCalls = ${on ? 'true' : 'false'}; ${NO_CALLS_JS}`).catch(() => {}); };
// Websites on the My WhatsApp bar (AiSensy…): a file dropped on the page goes into the page's own file picker,
// as if it was chosen with the attach button. Pages that take drops themselves keep doing that.
// Ctrl+V on a website (AiSensy…): the app reads the clipboard itself, so a copied photo or a copied file is attached
// whatever box the cursor is in (the page's own paste drops photos). Text on the clipboard: normal paste.
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf',
  mp4: 'video/mp4', mov: 'video/quicktime', mp3: 'audio/mpeg', ogg: 'audio/ogg', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv', txt: 'text/plain', zip: 'application/zip' };
function clipFiles() {
  const paths = [];
  try {
    if (process.platform === 'win32') {
      const w = clipboard.readBuffer('FileNameW').toString('ucs2').replace(/\0+$/, ''); if (w) paths.push(w);
    } else if (process.platform === 'darwin') {
      const u = clipboard.read('public.file-url'); if (u) paths.push(decodeURIComponent(u.replace(/^file:\/\//, '')));
    }
  } catch {}
  const files = paths.filter(f => { try { return fs.statSync(f).isFile(); } catch { return false; } }).map(f => {
    const ext = path.extname(f).slice(1).toLowerCase();
    return { name: path.basename(f), type: MIME[ext] || 'application/octet-stream', b64: fs.readFileSync(f).toString('base64') };
  });
  if (files.length) return files;
  const img = clipboard.readImage();
  if (!img.isEmpty() && !clipboard.readText().trim()) return [{ name: 'photo-' + Date.now() + '.png', type: 'image/png', b64: img.toPNG().toString('base64') }];
  return [];
}
function pasteFiles(wc) { const files = clipFiles(); if (!files.length) return false; wc.executeJavaScript('window.__pllGive && window.__pllGive(' + JSON.stringify(files) + ')').catch(() => {}); return true; }

const SITE_DROP = `(() => {
  if (window.__pllDrop) return; window.__pllDrop = 1;
  const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  const tip = t => { let d = document.getElementById('__pllTip'); if (!d) { d = document.createElement('div'); d.id = '__pllTip';
    d.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;background:#111827;color:#fff;padding:10px 16px;border-radius:10px;font:600 14px system-ui;box-shadow:0 6px 24px rgba(0,0,0,.3)';
    document.body.appendChild(d); } d.textContent = t; d.style.display = 'block'; clearTimeout(d._t); d._t = setTimeout(() => d.style.display = 'none', 3500); };
  const fits = (i, f) => { const a = (i.accept || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean); if (!a.length) return true;
    const t = (f.type || '').toLowerCase(), n = f.name.toLowerCase();
    return a.some(x => x === t || (x.endsWith('/*') && t.startsWith(x.slice(0, -1))) || (x.startsWith('.') && n.endsWith(x))); };
  addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  const give = (files, how) => {
    const ins = [...document.querySelectorAll('input[type=file]')].filter(i => !i.disabled);
    if (!ins.length) return tip('Click the attach button once, then ' + how + ' the file again');
    // the box made for this kind of file wins (photo box for a photo), then a box that takes anything
    const score = i => !fits(i, files[0]) ? 0 : (i.accept || '').trim() ? 2 : 1;
    const pick = ins.reduce((b, i) => score(i) >= score(b) ? i : b, ins[0]);
    const dt = new DataTransfer(); (pick.multiple ? files : files.slice(0, 1)).forEach(f => dt.items.add(f));
    pick.files = dt.files;
    pick.dispatchEvent(new Event('input', { bubbles: true })); pick.dispatchEvent(new Event('change', { bubbles: true }));
    tip(files.length > 1 && !pick.multiple ? 'Added the first file (this box takes one at a time)' : 'File added');
  };
  window.__pllGive = list => give(list.map(x => { const b = atob(x.b64), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new File([u], x.name, { type: x.type }); }), 'paste');
  addEventListener('drop', e => {
    if (!hasFiles(e) || e.defaultPrevented) return; e.preventDefault();
    const files = [...e.dataTransfer.files]; if (files.length) give(files, 'drop');
  });
  // a copied photo (or file) pasted with Ctrl+V: same as attaching it. Caught before the page's own text box, because
  // AiSensy's message box takes the paste and drops the photo. Paste with any text in it is left to the page.
  addEventListener('paste', e => {
    const cd = e.clipboardData; if (!cd) return;
    const files = [...cd.files]; if (!files.length || cd.getData('text/plain').trim()) return;
    e.preventDefault(); e.stopImmediatePropagation();
    give(files.map((f, i) => f.name && f.name !== 'image.png' ? f : new File([f], 'photo-' + Date.now() + (i ? '-' + i : '') + '.' + ((f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')), { type: f.type })), 'paste');
  }, true);
})();`;
function waView(id) {
  if (WA.has(id)) return WA.get(id).view;
  const ses = session.fromPartition('persist:wa-' + id);
  ses.setUserAgent(chromeUA());
  ses.setPermissionRequestHandler((_wc, perm, ok) => ok(['notifications', 'media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen'].includes(perm)));
  const view = new WebContentsView({ webPreferences: { session: ses, contextIsolation: true, sandbox: true, spellcheck: true, backgroundThrottling: false } });
  view.setBackgroundColor('#ffffff');
  const wc = view.webContents;
  wc.setUserAgent(chromeUA());
  asChrome(wc);
  let healed = 0;
  wc.on('did-finish-load', async () => {
    if (isSite(id)) { wc.executeJavaScript(SITE_DROP).catch(() => {}); return; }
    setNoCalls(wc, cfg.wa.find(x => x.id === id)?.noCalls !== false);
    try {
      const old = await wc.executeJavaScript(`!!document.querySelector('a[href*="google.com/chrome"]') && /Chrome \\d+\\+/.test(document.body.innerText)`);
      if (old && healed++ < 2) waFresh(ses, wc);
    } catch {}
  });
  wc.on('console-message', (...a) => {
    const msg = String(a[2] ?? a[0]?.message ?? ''); if (!msg.startsWith('PLL_CALL_DECLINED:')) return;
    const who = msg.slice(18), acc = cfg.wa.find(x => x.id === id);
    notifyWa(id, `WhatsApp call declined${cfg.wa.length > 1 ? ' · ' + (acc?.name || '') : ''}`, who ? `From ${who}` : 'A call was declined');
    send('wa-call', { id, who, at: new Date().toISOString() });
  });
  editMenu(wc);
  wc.setWindowOpenHandler(({ url }) => {
    // a website: its sign-in pop-ups (Google…) open in a small window with the same sign-in store; WhatsApp: links go to the browser
    if (isSite(id) && /^https?:/.test(url)) return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 720, parent: win, autoHideMenuBar: true, webPreferences: { session: ses, contextIsolation: true, sandbox: true } } };
    if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' };
  });
  wc.on('before-input-event', (e, i) => {
    if (!isSite(id) || i.type !== 'keyDown' || i.alt || i.shift || !(i.control || i.meta) || i.key.toLowerCase() !== 'v') return;
    if (pasteFiles(wc)) e.preventDefault();
  });
  wc.on('will-navigate', (e, url) => {
    if (url.startsWith('file:')) return e.preventDefault();   // a file dropped where the page takes none: never open it outside
    if (isSite(id) ? !/^https?:/.test(url) : !url.startsWith(WA_URL)) { e.preventDefault(); shell.openExternal(url); }
  });
  wc.on('page-title-updated', (_e, title) => {
    if (!win || win.isDestroyed() || wc.isDestroyed() || isSite(id)) return;   // 1.4.1: the window was closed (crash "Object has been destroyed")
    const n = Number((title.match(/^\((\d+)\)/) || [])[1] || 0), w = WA.get(id);
    if (w && w.unread !== n) {
      const more = n > w.unread; w.unread = n; send('wa-unread', { id, n, total: waTotal() });
      if (more && !win.isFocused()) win.flashFrame(true);
      // WhatsApp's own pop-up does not always show inside the app: say it ourselves (count only, never the text)
      if (more && (!win.isFocused() || waShown !== id) && Date.now() - (w.toldAt || 0) > 20000) {
        w.toldAt = Date.now(); const a = cfg.wa.find(x => x.id === id);
        notifyWa(id, `WhatsApp${cfg.wa.length > 1 ? ' · ' + (a?.name || '') : ''}`, `${n} unread message${n === 1 ? '' : 's'}`);
      }
      updateTray();
    }
  });
  wc.on('did-fail-load', (_e, code, _d, _u, isMain) => { if (isMain && code !== -3) setTimeout(() => !wc.isDestroyed() && wc.loadURL(homeOf(id)), 15000); });
  // once per number after this update: drop WhatsApp's saved offline page from the older app version
  waFresh(ses, wc, id);   // every start: drop WhatsApp's saved offline page (the sign-in stays), then load
  WA.set(id, { view, unread: 0 });
  return view;
}
const waTotal = () => [...WA.values()].reduce((s, w) => s + w.unread, 0);
function layoutBoth() { layoutWa(); layoutSide(); }
function layoutWa() {
  if (!win || !waShown || !waRect || offline) return;
  const z = win.webContents.getZoomFactor(), v = waView(waShown);
  v.setBounds({ x: Math.round(waRect.x * z), y: Math.round(waRect.y * z), width: Math.max(0, Math.round(waRect.width * z)), height: Math.max(0, Math.round(waRect.height * z)) });
}
function waShow(id, rect) {
  if (!cfg.wa.some(a => a.id === id)) return;
  if (waShown && waShown !== id) waHide();
  waRect = rect; waShown = id;
  const v = waView(id);
  if (!win.contentView.children.includes(v)) win.contentView.addChildView(v);
  layoutWa();
}
function waHide() { if (!waShown) return; const w = WA.get(waShown); if (w && win.contentView.children.includes(w.view)) win.contentView.removeChildView(w.view); waShown = null; }
function openWaFromLink(url) {
  // wa.me/91XXXXXXXXXX?text=... → open that chat in the first number (or the number shown now)
  let target = WA_URL;
  try {
    const u = new URL(url), phone = (u.hostname === 'wa.me' ? u.pathname.slice(1) : u.searchParams.get('phone') || '').replace(/\D/g, ''), text = u.searchParams.get('text') || '';
    if (phone) target = `${WA_URL}send?phone=${phone}${text ? '&text=' + encodeURIComponent(text) : ''}`;
  } catch {}
  const id = (waShown && !isSite(waShown) ? waShown : null) || waOnly()[0]?.id; if (!id) return;
  waView(id).webContents.loadURL(target);
  showWin(); send('go', 'whatsapp', id);
}
function waStartAll() { for (const a of cfg.wa) waView(a.id); }   // in the background: notifications and unread counts work on every page

// ---------- side browser beside WhatsApp (mini browser, Sheets, saved links) ----------
let side = null, sideRect = null, sideOn = false;
function sideView() {
  if (side && !side.webContents.isDestroyed()) return side;
  const ses = session.fromPartition('persist:side');
  ses.setUserAgent(chromeUA());
  ses.setPermissionRequestHandler((_wc, perm, ok) => ok(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen'].includes(perm)));
  side = new WebContentsView({ webPreferences: { session: ses, contextIsolation: true, sandbox: true, spellcheck: true } });
  side.setBackgroundColor('#ffffff');
  const wc = side.webContents;
  wc.setUserAgent(chromeUA()); asChrome(wc); editMenu(wc);
  wc.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) wc.loadURL(url); return { action: 'deny' }; });   // new tabs open here
  const tell = () => { try { send('side-state', { url: wc.getURL(), title: wc.getTitle(), back: wc.navigationHistory.canGoBack(), fwd: wc.navigationHistory.canGoForward(), loading: wc.isLoading() }); } catch {} };
  for (const ev of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-start-loading', 'did-stop-loading']) wc.on(ev, tell);
  return side;
}
function layoutSide() {
  if (!win || !sideOn || !sideRect || offline) return;
  const z = win.webContents.getZoomFactor();
  sideView().setBounds({ x: Math.round(sideRect.x * z), y: Math.round(sideRect.y * z), width: Math.max(0, Math.round(sideRect.width * z)), height: Math.max(0, Math.round(sideRect.height * z)) });
}
function sideShow(rect, url) {
  const v = sideView(); sideRect = rect; sideOn = true;
  if (!win.contentView.children.includes(v)) win.contentView.addChildView(v);
  layoutSide();
  if (url) { const u = /^https?:\/\//i.test(url) ? url : /\.[a-z]{2,}/i.test(url) && !/\s/.test(url) ? 'https://' + url : 'https://www.google.com/search?q=' + encodeURIComponent(url); v.webContents.loadURL(u); }
}
function sideHide() { if (side && win.contentView.children.includes(side)) win.contentView.removeChildView(side); sideOn = false; }

// ---------- Bluetooth chooser ----------
// Lists every device Electron reports (also those without a name), updates while devices arrive, can search again
// and forget the saved printer. A printer that asks for pairing (Windows) is confirmed by setBluetoothPairingHandler.
let bt = null;   // { cb, win, devices, again }
const btList = () => (bt?.devices || []).map(d => ({ id: d.deviceId, name: d.deviceName || 'Unknown device', saved: !!cfg.btLast && d.deviceName === cfg.btLast }));
const btSend = () => { if (bt?.win && !bt.win.isDestroyed()) bt.win.webContents.send('bt-devices', { list: btList(), saved: cfg.btLast || '', again: !!bt.again }); };
let btClosedAt = 0;   // the chooser was closed while searching again: that new search is cancelled
function btSelect(devices, cb) {
  if (!bt && Date.now() - btClosedAt < 5000) { btClosedAt = 0; cb(''); return; }
  const last = devices.find(d => cfg.btLast && d.deviceName === cfg.btLast);
  if (last && !bt?.win) { cb(last.deviceId); return; }   // the saved printer is on: no chooser
  if (!bt) {
    bt = { cb, devices };
    bt.win = new BrowserWindow({ parent: win, modal: true, width: 440, height: 520, resizable: false, minimizable: false, maximizable: false, title: 'Choose the sticker printer', icon: ICON, autoHideMenuBar: true,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b1220' : '#ffffff', webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true } });
    bt.win.setMenu(null);
    bt.win.loadFile(path.join(__dirname, 'pages', 'bluetooth.html'));
    bt.win.on('closed', () => { if (bt) { const c = bt.cb; if (!c) btClosedAt = Date.now(); bt = null; c?.(''); } });
  }
  bt.cb = cb; bt.devices = devices; bt.again = false;
  btSend();
}
ipcMain.on('bt-pick', (e, id) => {
  if (!bt || e.sender !== bt.win.webContents) return;
  if (id && !bt.cb) return;   // searching again: the list comes back in a moment
  const d = bt.devices.find(x => x.deviceId === id); if (d?.deviceName) { cfg.btLast = d.deviceName; saveCfg(); }
  const b = bt; bt = null; b.cb?.(id || ''); b.win.close();
});
ipcMain.on('bt-ready', e => { if (pinWin && e.sender === pinWin.webContents) return e.sender.send('bt-ask-pin', ''); if (bt && e.sender === bt.win.webContents) btSend(); });
// Search again: end this search and start a new one from the page (with a user gesture, so Chrome allows it); the window stays
ipcMain.on('bt-again', async e => {
  if (!bt || e.sender !== bt.win.webContents) return;
  const c = bt.cb; bt.cb = null; bt.devices = []; bt.again = true; btSend();
  try { await win.webContents.executeJavaScript('window.__pllBtAgain = Date.now(); 1', true); } catch {}
  c?.('');
  setTimeout(() => win.webContents.executeJavaScript('window.pllBtAgain ? window.pllBtAgain() : 0', true).catch(() => {}), 400);
});
ipcMain.on('bt-forget', e => {
  if (!bt || e.sender !== bt.win.webContents) return;
  cfg.btLast = ''; saveCfg(); btSend();
});
// a printer that asks to pair: confirm it; a PIN is asked in the chooser (printers often use 0000 or 1234)
let btPin = null, pinWin = null;
ipcMain.on('bt-pin', (e, pin) => { const f = btPin; btPin = null; f?.(pin); if (pinWin && !pinWin.isDestroyed()) pinWin.close(); pinWin = null; });
function btPairing(details, callback) {
  if (details.pairingKind !== 'providePin') return callback({ confirmed: true });   // "confirm" / "confirmPin": the printer has no screen, so yes
  btPin = pin => callback(pin ? { confirmed: true, pin: String(pin) } : { confirmed: false });
  if (bt?.win && !bt.win.isDestroyed()) return bt.win.webContents.send('bt-ask-pin', details.deviceId);
  // the chooser is already closed (pairing comes when connecting): a small window asks for the PIN
  pinWin = new BrowserWindow({ parent: win, modal: true, width: 380, height: 230, resizable: false, minimizable: false, maximizable: false, title: 'Printer PIN', icon: ICON, autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b1220' : '#ffffff', webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true } });
  pinWin.setMenu(null);
  pinWin.loadFile(path.join(__dirname, 'pages', 'bluetooth.html'), { hash: 'pin' });
  pinWin.on('closed', () => { pinWin = null; const f = btPin; btPin = null; f?.(''); });
}

// ---------- notifications, badge, tray ----------
function notify({ title, body, page }) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: String(title || 'PLL Office').slice(0, 120), body: String(body || '').slice(0, 240), icon: ICON, silent: false });
  n.on('click', () => { showWin(); if (page) send('go', page); });
  n.show();
}
function notifyWa(id, title, body) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: String(title).slice(0, 120), body: String(body).slice(0, 240), icon: ICON, silent: false });
  n.on('click', () => { showWin(); send('go', 'whatsapp', id); });
  n.show();
}
function updateTray() {
  if (!tray) return;
  const wa = waTotal();
  tray.setToolTip('PLL Office' + (badgeN ? ` · ${badgeN} waiting` : '') + (wa ? ` · WhatsApp ${wa}` : ''));
}
let badgeN = 0;
function setBadge(n, png) {
  badgeN = n;
  if (win && process.platform === 'win32') win.setOverlayIcon(n && png ? nativeImage.createFromDataURL(png) : null, n ? `${n} waiting` : '');
  updateTray();
}
function trayMenu() {
  const login = app.getLoginItemSettings();
  return Menu.buildFromTemplate([
    { label: 'Open PLL Office', click: showWin },
    { label: 'WhatsApp', click: () => { showWin(); send('go', 'whatsapp'); } },
    { type: 'separator' },
    { label: 'Start with Windows', type: 'checkbox', checked: login.openAtLogin, click: m => app.setLoginItemSettings({ openAtLogin: m.checked, args: ['--hidden'] }) },
    { label: 'Check for updates', click: () => checkUpdates(true) },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]);
}
function createTray() {
  tray = new Tray(nativeImage.createFromPath(TRAY_ICON));
  tray.setToolTip('PLL Office');
  tray.on('click', showWin);
  tray.on('right-click', () => tray.popUpContextMenu(trayMenu()));
}

// ---------- updates of the desktop app ----------
let updater = null, updateReady = false, updateVer = '';
function checkUpdates(manual) {
  if (!app.isPackaged) { if (manual) notify({ title: 'Updates', body: 'Updates work in the installed app only.' }); return; }
  // Mac has no Apple signing account, so the usual updater cannot run: our own one downloads the new app and swaps it in
  if (process.platform === 'darwin') { macCheck(manual).catch(e => { if (manual) notify({ title: 'Update check failed', body: String(e?.message || e).slice(0, 160) }); }); return; }
  try {
    if (!updater) {
      updater = require('electron-updater').autoUpdater;
      updater.autoDownload = true; updater.autoInstallOnAppQuit = true;
      updater.on('update-downloaded', i => { updateReady = true; updateVer = i.version; notify({ title: `PLL Office ${i.version} is ready`, body: 'It installs the next time PLL Office is closed from the tray, or click here and choose Restart in Settings → This computer.', page: 'settings' }); send('update', { ready: true, version: i.version }); });
      updater.on('update-not-available', () => { if (manual) notify({ title: 'PLL Office is up to date', body: `Version ${app.getVersion()}` }); });
      updater.on('error', e => { if (manual) notify({ title: 'Update check failed', body: String(e?.message || e).slice(0, 160) }); });
    }
    updater.checkForUpdates().catch(() => {});
  } catch {}
}

// ---------- Mac: update without Apple signing ----------
// Reads the newest GitHub release, downloads PLL-Office-<v>-Mac.zip (in the background), unpacks it with ditto, and on
// "Restart" a small script waits for the app to close, moves the old app to the temp folder (not deleted), puts the new
// one in its place, clears the download mark (so macOS does not block it) and opens it.
const REPO = 'Pixelledlights110/pll-office-desktop';
let macNew = null;   // { version, app: path of the unpacked new app }
const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function macCheck(manual) {
  if (macNew) { if (manual) notify({ title: `PLL Office ${macNew.version} is ready`, body: 'Settings → This computer → Restart to update.', page: 'settings' }); return; }
  const r = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { 'User-Agent': 'PLL-Office', Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  const rel = await r.json(), ver = String(rel.tag_name || '').replace(/^v/, '');
  if (!newer(ver, app.getVersion())) { if (manual) notify({ title: 'PLL Office is up to date', body: `Version ${app.getVersion()}` }); return; }
  const asset = (rel.assets || []).find(a => /-Mac\.zip$/i.test(a.name));
  if (!asset) { if (manual) notify({ title: `PLL Office ${ver} is out`, body: 'The Mac file is not ready yet. Try again later.' }); return; }
  const os = require('os'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pll-update-')), zip = path.join(dir, asset.name);
  const d = await net.fetch(asset.browser_download_url, { headers: { 'User-Agent': 'PLL-Office' } });
  if (!d.ok) throw new Error(`Download failed (${d.status})`);
  fs.writeFileSync(zip, Buffer.from(await d.arrayBuffer()));
  await new Promise((ok, no) => require('child_process').execFile('/usr/bin/ditto', ['-x', '-k', zip, dir], e => e ? no(e) : ok()));
  const name = fs.readdirSync(dir).find(f => f.endsWith('.app'));
  if (!name) throw new Error('The downloaded file has no app inside');
  macNew = { version: ver, app: path.join(dir, name) };
  updateReady = true; updateVer = ver;
  notify({ title: `PLL Office ${ver} is ready`, body: 'Click here, then Settings → This computer → Restart to update. It also updates the next time you quit PLL Office.', page: 'settings' });
  send('update', { ready: true, version: ver });
}
function macInstall(relaunch = true) {
  if (!macNew) return false;
  const cur = path.resolve(process.execPath, '..', '..', '..');   // …/PLL Office.app
  if (!cur.endsWith('.app')) return false;
  const old = path.join(require('os').tmpdir(), `PLL-Office-old-${Date.now()}.app`);
  const q = v => `'${String(v).replace(/'/g, `'\\''`)}'`;
  const sh = `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.5; done
mv ${q(cur)} ${q(old)} && /usr/bin/ditto ${q(macNew.app)} ${q(cur)} || { mv ${q(old)} ${q(cur)}; ${relaunch ? `open ${q(cur)};` : ''} exit 1; }
/usr/bin/xattr -cr ${q(cur)}
${relaunch ? `open ${q(cur)}` : ''}`;
  const c = require('child_process').spawn('/bin/sh', ['-c', sh], { detached: true, stdio: 'ignore' });
  c.unref(); macNew = null;
  return true;
}

// ---------- bridge for the PLL Office page (only our own pages may call it) ----------
const ok = e => { try { const u = e.senderFrame?.url || e.sender.getURL(); return isApp(u) || u.startsWith('file:'); } catch { return false; } };
const handle = (ch, fn) => ipcMain.handle(ch, (e, ...a) => (ok(e) ? fn(e, ...a) : null));
ipcMain.on('info', e => { e.returnValue = { version: app.getVersion(), platform: process.platform, packaged: app.isPackaged }; });
handle('cfg-get', () => ({ url: appUrl(), defaultUrl: DEFAULT_URL, printers: cfg.printers, closeToTray: cfg.closeToTray, startWithWindows: app.getLoginItemSettings().openAtLogin, zoom: cfg.zoom, btLast: cfg.btLast, billDir: billDir(), version: app.getVersion(), updateReady }));
handle('cfg-set', (_e, p = {}) => {
  if (p.printers && typeof p.printers === 'object') cfg.printers = { label: String(p.printers.label || ''), a4: String(p.printers.a4 || ''), a5: String(p.printers.a5 || '') };
  if ('closeToTray' in p) cfg.closeToTray = !!p.closeToTray;
  if ('startWithWindows' in p) app.setLoginItemSettings({ openAtLogin: !!p.startWithWindows, args: ['--hidden'] });
  if ('btLast' in p) cfg.btLast = String(p.btLast || '');
  if ('url' in p) { const u = String(p.url || '').trim(); if (/^https:\/\/[^/\s]+\/?$/.test(u)) { cfg.url = u.endsWith('/') ? u : u + '/'; saveCfg(); setTimeout(() => win.loadURL(appUrl()), 200); } else return { error: 'Use the full address, e.g. https://office.pixelledlights.com' }; }
  saveCfg(); return { ok: true };
});
handle('printers', async e => (await e.sender.getPrintersAsync()).map(p => ({ name: p.name, display: p.displayName || p.name, isDefault: !!p.isDefault })));
// kind: 'label' (4x6) or 'a4'. A printer picked in Settings → This computer prints without a dialog.
handle('print', (e, kind) => new Promise(res => {
  const name = (cfg.printers || {})[kind] || '';
  const opts = { silent: !!name, printBackground: true, deviceName: name || undefined, margins: { marginType: kind === 'label' ? 'none' : 'default' } };
  if (kind === 'label') opts.pageSize = { width: 101600, height: 152400 };       // 4 x 6 inch in microns
  e.sender.print(opts, (done, why) => res({ ok: done, error: done ? '' : why || '' }));
}));
handle('print-test', (e, kind) => new Promise(res => {
  const name = (cfg.printers || {})[kind]; if (!name) return res({ ok: false, error: 'Pick a printer first' });
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  const html = kind === 'label'
    ? '<html><body style="margin:0;font:700 28px Arial;display:flex;align-items:center;justify-content:center;height:6in;width:4in;border:2px solid #000;box-sizing:border-box">Pixel LED Lights<br>Test label 4 x 6</body></html>'
    : '<html><body style="font:16px Arial;padding:40px"><h2>Pixel LED Lights</h2><p>Test page from PLL Office.</p></body></html>';
  w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).then(() => w.webContents.print({ silent: true, deviceName: name, printBackground: true, ...(kind === 'label' ? { pageSize: { width: 101600, height: 152400 }, margins: { marginType: 'none' } } : {}) }, (d, why) => { w.destroy(); res({ ok: d, error: d ? '' : why || '' }); }));
}));
// ---------- bills: every bill is saved as an A5 PDF in a folder (by month), then printed ----------
const billDir = () => cfg.billDir || path.join(app.getPath('documents'), 'PLL Bills');
handle('bill', (_e, html, name, o = {}) => new Promise(res => {
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  const safe = String(name || 'bill').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);
  w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(String(html || ''))).then(async () => {
    let file = '';
    try {
      const pdf = await w.webContents.printToPDF({ pageSize: 'A5', printBackground: true, margins: { marginType: 'none' } });
      const dir = path.join(billDir(), new Date().toISOString().slice(0, 7));
      fs.mkdirSync(dir, { recursive: true }); file = path.join(dir, safe + '.pdf'); fs.writeFileSync(file, pdf);
    } catch (err) { file = ''; }
    if (o.print === false) { w.destroy(); return res({ ok: true, file }); }
    const name = (cfg.printers || {}).a5 || (cfg.printers || {}).a4 || '';
    w.webContents.print({ silent: !!name, deviceName: name || undefined, printBackground: true, pageSize: 'A5', margins: { marginType: 'none' } }, (d, why) => { w.destroy(); res({ ok: d, file, error: d ? '' : why || '' }); });
  });
}));
// Opens a saved bill PDF, or the folder. The path is resolved first: "<bills>\\..\\..\\x.exe" starts with the folder name
// but points outside it, and openPath would run it. Only .pdf files inside the bills folder are opened.
handle('open-bills', (_e, file) => {
  const dir = path.resolve(billDir()), f = file ? path.resolve(String(file)) : '';
  return shell.openPath(f && f.startsWith(dir + path.sep) && /\.pdf$/i.test(f) ? f : dir);
});
// ---------- reports: an A4 PDF in Documents\PLL Reports\<month>\ (books, statements), then opened ----------
const reportDir = () => path.join(app.getPath('documents'), 'PLL Reports');
handle('report', (_e, html, name, o = {}) => new Promise(res => {
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  const safe = String(name || 'report').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 90);
  w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(String(html || ''))).then(async () => {
    try {
      const pdf = await w.webContents.printToPDF({ pageSize: 'A4', landscape: !!o.landscape, printBackground: true, margins: { marginType: 'default' } });
      const dir = path.join(reportDir(), new Date().toISOString().slice(0, 7));
      fs.mkdirSync(dir, { recursive: true }); const file = path.join(dir, safe + '.pdf'); fs.writeFileSync(file, pdf);
      if (o.open !== false) shell.openPath(file);
      res({ ok: true, file });
    } catch (err) { res({ ok: false, error: String(err && err.message || err) }); }
    w.destroy();
  });
}));
handle('open-reports', () => { fs.mkdirSync(reportDir(), { recursive: true }); return shell.openPath(reportDir()); });
// ---------- parcel photos: a copy of every photo on this computer (Documents\PLL Photos\date\parcel\kind.jpg) ----------
const photoDir = () => path.join(app.getPath('documents'), 'PLL Photos');
handle('save-photo', (_e, buf, rel) => {
  try {
    const parts = String(rel || '').split('/').map(x => x.replace(/[\\/:*?"<>|]+/g, '-').replace(/^\.+/, '').slice(0, 80)).filter(Boolean).slice(-3);
    if (!parts.length || !/\.jpe?g$/i.test(parts[parts.length - 1])) return { ok: false };
    const file = path.join(photoDir(), ...parts);
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(buf));
    return { ok: true, file };
  } catch { return { ok: false }; }
});
handle('open-photos', () => { fs.mkdirSync(photoDir(), { recursive: true }); return shell.openPath(photoDir()); });
handle('pick-bills-folder', async () => { const r = await require('electron').dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: billDir() }); if (!r.canceled && r.filePaths[0]) { cfg.billDir = r.filePaths[0]; saveCfg(); } return billDir(); });
handle('notify', (_e, o = {}) => notify(o));
handle('badge', (_e, n, png) => setBadge(Number(n) || 0, typeof png === 'string' && png.startsWith('data:image/png') ? png : ''));
handle('flash', () => { if (win && !win.isDestroyed() && !win.isFocused()) win.flashFrame(true); });
handle('update-now', () => {
  if (process.platform === 'darwin') { if (macNew) { quitting = true; macInstall(true); app.quit(); } else checkUpdates(true); return; }
  if (updateReady && updater) { quitting = true; updater.quitAndInstall(); } else checkUpdates(true);
});
// WhatsApp numbers
handle('wa-list', () => cfg.wa.map(a => ({ ...a, noCalls: a.noCalls !== false, unread: WA.get(a.id)?.unread || 0 })));
handle('wa-add', (_e, name, url) => {
  let site = '';
  if (url) { try { const u = new URL(/^https?:\/\//i.test(String(url).trim()) ? String(url).trim() : 'https://' + String(url).trim()); if (!/^https?:$/.test(u.protocol)) throw 0; site = u.href; } catch { throw new Error('That is not a web address'); } }
  const id = 'wa' + Date.now().toString(36); cfg.wa.push({ id, name: String(name || (site ? new URL(site).hostname : 'WhatsApp')).slice(0, 40), ...(site ? { url: site } : {}) }); saveCfg(); waView(id); return id;
});
handle('wa-rename', (_e, id, name) => { const a = cfg.wa.find(x => x.id === id); if (a) { a.name = String(name || a.name).slice(0, 40); saveCfg(); } });
handle('wa-remove', async (_e, id) => {
  const w = WA.get(id);
  if (w) { if (waShown === id) waHide(); w.view.webContents.close(); WA.delete(id); }
  cfg.wa = cfg.wa.filter(a => a.id !== id); saveCfg();
  await session.fromPartition('persist:wa-' + id).clearStorageData().catch(() => {});   // signs that number out of this computer
  send('wa-unread', { id, n: 0, total: waTotal() }); updateTray();
});
handle('wa-calls', (_e, id, on) => { const a = cfg.wa.find(x => x.id === id); if (!a) return false; a.noCalls = !!on; saveCfg(); setNoCalls(WA.get(id)?.view.webContents, !!on); return a.noCalls; });
handle('wa-show', (_e, id, rect) => waShow(id, rect));
handle('wa-bounds', (_e, rect) => { waRect = rect; layoutWa(); });
handle('wa-hide', () => { waHide(); sideHide(); });
handle('side-show', (_e, rect, url) => sideShow(rect, url ? String(url).slice(0, 2000) : ''));
handle('side-bounds', (_e, rect) => { sideRect = rect; layoutSide(); });
handle('side-hide', () => sideHide());
handle('side-go', (_e, what) => { if (!side) return; const wc = side.webContents, h = wc.navigationHistory; if (what === 'back' && h.canGoBack()) h.goBack(); else if (what === 'fwd' && h.canGoForward()) h.goForward(); else if (what === 'reload') wc.reload(); else if (what === 'out') shell.openExternal(wc.getURL()); });
handle('wa-reload', (_e, id) => { const w = WA.get(id); if (w) waFresh(w.view.webContents.session, w.view.webContents, id); });
handle('wa-open-chat', (_e, phone, text) => openWaFromLink(`https://wa.me/${String(phone || '').replace(/\D/g, '')}${text ? '?text=' + encodeURIComponent(text) : ''}`));
handle('retry', () => win.loadURL(appUrl()));
// seller screens: Windows and Mac leave this window out of screenshots and screen recordings
handle('protect', (_e, on) => { try { win.setContentProtection(!!on); return true; } catch { return false; } });

// ---------- start ----------
app.on('second-instance', showWin);
app.on('before-quit', () => { quitting = true; if (process.platform === 'darwin' && macNew) macInstall(false); });   // Mac: a downloaded update goes in when the app is quit
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.whenReady().then(() => {
  loadCfg();
  nativeTheme.themeSource = 'system';
  const PERMS = ['notifications', 'media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'bluetooth'];
  session.defaultSession.setPermissionRequestHandler((wc, perm, okFn) => okFn(isApp(wc.getURL()) && PERMS.includes(perm)));
  // checks: Bluetooth for PLL Office only; everything else as Electron's default (allowed), so WhatsApp and the side panel work as before
  session.defaultSession.setPermissionCheckHandler((wc, perm, origin) => perm === 'bluetooth' ? isApp(origin || wc?.getURL() || '') : true);
  session.defaultSession.setBluetoothPairingHandler(btPairing);
  // Downloads from PLL Office (Download PDF, Excel, CSV) go straight into the Downloads folder, no Save window (8 Dec 2026)
  session.defaultSession.on('will-download', (_e, item) => {
    try {
      // one folder for everything (owner, 8 Dec 2026): the bills folder when it is set, else Downloads
      const dir = (cfg.billDir && fs.existsSync(cfg.billDir)) ? cfg.billDir : app.getPath('downloads'), base = (item.getFilename() || 'download').replace(/[\\/:*?"<>|]+/g, '_');
      const ext = path.extname(base), stem = base.slice(0, base.length - ext.length);
      let file = path.join(dir, base), n = 1;
      while (fs.existsSync(file)) file = path.join(dir, `${stem} (${n++})${ext}`);
      item.setSavePath(file);
      item.once('done', (_ev, state) => { if (state === 'completed') { send('download-done', { file, name: path.basename(file) }); try { new Notification({ title: 'Downloaded', body: path.basename(file) + ' is saved in ' + path.basename(dir) }).show(); } catch {} } });
    } catch { /* the Save window shows as before */ }
  });   // Windows: printers that ask for pairing connect
  uiServe();
  createWindow();
  createTray();
  setTimeout(waStartAll, 4000);                 // after PLL Office is on screen
  setTimeout(() => checkUpdates(false), 15000);
  setInterval(() => checkUpdates(false), 3600e3);                       // every hour
  setInterval(() => { if (updateReady) send('update', { ready: true, version: updateVer }); }, 30 * 60e3);   // remind until restarted
});

// ---------------- sound guard (8 Dec 2026, owner: staff must not turn the computer's sound down or mute it) ----------------
// PLL Office asks for a level (Admin's staff volume, 0 = off). Every 15 seconds the app reads the system volume; if it is
// muted or lower than the level, it puts it back and tells the page (which tells the owner). Physical speaker knobs and
// unplugged speakers are outside the computer and cannot be controlled.
const SG = { level: 0, t: null, busy: false };
const WIN_VOL = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume { int f(); int g(); int h(); int i(); int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext); int j(); int GetMasterVolumeLevelScalar(out float pfLevel); int k(); int l(); int m(); int n(); int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid pguidEventContext); int GetMute(out bool pbMute); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid id, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object aev); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int f(); int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorComObject { }
public class PllVol {
  static IAudioEndpointVolume V() { var e = new MMDeviceEnumeratorComObject() as IMMDeviceEnumerator; IMMDevice d; e.GetDefaultAudioEndpoint(0, 1, out d); var id = typeof(IAudioEndpointVolume).GUID; object o; d.Activate(ref id, 23, IntPtr.Zero, out o); return o as IAudioEndpointVolume; }
  public static string Hold(float want) { var v = V(); float lv; bool m; v.GetMasterVolumeLevelScalar(out lv); v.GetMute(out m); int was = (int)Math.Round(lv * 100); bool fix = false;
    if (m) { v.SetMute(false, Guid.Empty); fix = true; } if (lv + 0.005f < want) { v.SetMasterVolumeLevelScalar(want, Guid.Empty); fix = true; }
    return (fix ? "1" : "0") + "," + was + "," + (m ? "1" : "0"); }
}
'@
[PllVol]::Hold(LEVEL)`;
function sgRun(level) {
  return new Promise(res => {
    const cp = require('child_process');
    if (process.platform === 'win32') {
      const ps = WIN_VOL.replace('LEVEL', (level / 100).toFixed(2));
      cp.execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true, timeout: 20000 }, (e, out) => {
        if (e) return res(null); const [f, was, m] = String(out).trim().split(/\r?\n/).pop().split(','); res({ fixed: f === '1', was: Number(was), muted: m === '1' }); });
    } else if (process.platform === 'darwin') {
      cp.execFile('/usr/bin/osascript', ['-e', 'set s to get volume settings', '-e', 'return (output volume of s as text) & "," & (output muted of s as text)'], { timeout: 10000 }, (e, out) => {
        if (e) return res(null); const [v, m] = String(out).trim().split(','); const was = Number(v), muted = m === 'true', fix = muted || was < level;
        if (!fix) return res({ fixed: false, was, muted });
        cp.execFile('/usr/bin/osascript', ['-e', `set volume output volume ${Math.max(was, level)} without output muted`], { timeout: 10000 }, () => res({ fixed: true, was, muted })); });
    } else res(null);
  });
}
async function sgTick() {
  if (!SG.level || SG.busy) return; SG.busy = true;
  try { const r = await sgRun(SG.level); if (r?.fixed) send('sound-fixed', { was: r.was, muted: r.muted }); } finally { SG.busy = false; }
}
handle('sound-hold', (_e, level) => {
  SG.level = Math.max(0, Math.min(100, Math.round(Number(level) || 0)));
  clearInterval(SG.t); SG.t = null;
  if (SG.level) { SG.t = setInterval(sgTick, 15000); sgTick(); }
  return { ok: true, level: SG.level, platform: process.platform };
});
