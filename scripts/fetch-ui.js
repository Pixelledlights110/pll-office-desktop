// Copies the PLL Office screens into the app (ui/), so the app opens from its own files, not from the server.
// Run at build time: node scripts/fetch-ui.js [https://office.pixelledlights.net]
const fs = require('fs'), path = require('path');
const FILES = { '/': 'index.html', '/app.css': 'app.css', '/app.js': 'app.js', '/m/shipdesk.js': 'm-shipdesk.js', '/m/costing.js': 'm-costing.js' };
(async () => {
  const origin = (process.argv[2] || 'https://office.pixelledlights.net').replace(/\/+$/, ''), dir = path.join(__dirname, '..', 'ui');
  fs.mkdirSync(dir, { recursive: true });
  const v = (await (await fetch(origin + '/api/health')).json()).version;
  if (!v) throw new Error('Server did not tell its version');
  for (const [p, f] of Object.entries(FILES)) {
    const r = await fetch(origin + p); if (!r.ok) throw new Error(`${p}: ${r.status}`);
    const b = Buffer.from(await r.arrayBuffer()); if (b.length < 500) throw new Error(`${p}: too small`);
    fs.writeFileSync(path.join(dir, f), b);
  }
  fs.writeFileSync(path.join(dir, 'version.txt'), v);
  console.log('PLL Office screens', v, 'copied into ui/');
})().catch(e => { console.error(e.message); process.exit(1); });
