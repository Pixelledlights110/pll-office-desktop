// What the PLL Office page can ask the desktop app to do. The main process checks that the caller is PLL Office.
const { contextBridge, ipcRenderer } = require('electron');

const info = ipcRenderer.sendSync('info');
const inv = (ch, ...a) => ipcRenderer.invoke(ch, ...a);
const on = (ch, fn) => { const h = (_e, ...a) => fn(...a); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };

contextBridge.exposeInMainWorld('pllDesktop', {
  version: info.version, sites: true, platform: info.platform, packaged: info.packaged,
  getConfig: () => inv('cfg-get'),
  setConfig: p => inv('cfg-set', p),
  printers: () => inv('printers'),
  print: kind => inv('print', kind),               // 'label' | 'a4'
  printTest: kind => inv('print-test', kind),
  bill: (html, name, o) => inv('bill', html, name, o),   // saves an A5 PDF in the bills folder, then prints (A5 printer, else A4)
  openBills: file => inv('open-bills', file),
  report: (html, name, o) => inv('report', html, name, o),   // A4 PDF in Documents\\PLL Reports, then opened
  openReports: () => inv('open-reports'),
  pickBillsFolder: () => inv('pick-bills-folder'),
  savePhoto: (buf, rel) => inv('save-photo', buf, rel),   // copy of a parcel photo in Documents\\PLL Photos
  openPhotos: () => inv('open-photos'),
  notify: o => inv('notify', o),                    // { title, body, page }
  badge: (n, png) => inv('badge', n, png),
  flash: () => inv('flash'),
  updateNow: () => inv('update-now'),
  retry: () => inv('retry'),
  protect: on => inv('protect', on),             // keep this window out of screenshots (seller screens)
  onGo: fn => on('go', fn),                         // (page, waId)
  onUpdate: fn => on('update', fn),
  wa: {
    list: () => inv('wa-list'),
    add: (name, url) => inv('wa-add', name, url),   // url (1.6.0): a website instead of a WhatsApp number
    rename: (id, name) => inv('wa-rename', id, name),
    remove: id => inv('wa-remove', id),
    show: (id, rect) => inv('wa-show', id, rect),
    bounds: rect => inv('wa-bounds', rect),
    hide: () => inv('wa-hide'),
    reload: id => inv('wa-reload', id),
    openChat: (phone, text) => inv('wa-open-chat', phone, text),
    onUnread: fn => on('wa-unread', fn),
    setCalls: (id, decline) => inv('wa-calls', id, decline),   // 1.5.0: decline WhatsApp calls on this number
    onCall: fn => on('wa-call', fn),
  },
  sound: {                                          // keep the computer's volume at Admin's level (0 = off)
    hold: level => inv('sound-hold', level),
    onFix: fn => on('sound-fixed', fn),
  },
  side: {
    show: (rect, url) => inv('side-show', rect, url),
    bounds: rect => inv('side-bounds', rect),
    hide: () => inv('side-hide'),
    go: what => inv('side-go', what),
    onState: fn => on('side-state', fn),
  },
  // Bluetooth chooser window only
  bt: { ready: () => ipcRenderer.send('bt-ready'), pick: id => ipcRenderer.send('bt-pick', id), onDevices: fn => on('bt-devices', fn),
    again: () => ipcRenderer.send('bt-again'), forget: () => ipcRenderer.send('bt-forget'), onAskPin: fn => on('bt-ask-pin', fn), pin: p => ipcRenderer.send('bt-pin', p) },
});
