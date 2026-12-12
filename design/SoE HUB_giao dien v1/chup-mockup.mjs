import { createRequire } from 'node:module';
const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const W = Number(process.env.W || 1440), H = Number(process.env.H || 900);
// Chụp mockup: node "design/SoE HUB_giao dien v1/chup-mockup.mjs" <thư mục ảnh> Main Inbox ...  (W=375 để chụp hẹp)
const [,, out, ...names] = process.argv;
const dir = new URL('./mockups/', import.meta.url).pathname;
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: W, height: H } });
p.on('pageerror', e => console.error('pageerror', e.message));
for (const n of names) { await p.goto('file://' + dir + n + '.dc.html'); await p.waitForTimeout(600); await p.screenshot({ path: out + '/mock-' + n + '.png', fullPage: true }); console.log('mock-' + n + '.png'); }
await b.close();
