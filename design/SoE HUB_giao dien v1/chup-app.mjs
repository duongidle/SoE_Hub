import { createRequire } from 'node:module';
const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const W = Number(process.env.W || 1440), H = Number(process.env.H || 900);
// Chụp app đang chạy (dev server 5173): node "design/SoE HUB_giao dien v1/chup-app.mjs" <thư mục ảnh> <email> <mật khẩu> <tên>=<đường dẫn> ...
const [,, out, email, pass, ...pairs] = process.argv;
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: W, height: H } });
await p.goto('http://localhost:5173/dang-nhap');
await p.getByLabel('Email').fill(email); await p.getByLabel('Mật khẩu').fill(pass);
await p.getByRole('button', { name: 'Đăng nhập' }).click();
await p.waitForURL(u => !u.pathname.startsWith('/dang-nhap'), { timeout: 15000 });
for (const pair of pairs) { const [name, path] = pair.split('='); await p.goto('http://localhost:5173' + path); await p.waitForTimeout(2500); await p.screenshot({ path: out + '/app-' + name + '.png' }); console.log('app-' + name + '.png', p.url()); }
await b.close();
