/* global Image, document */
/**
 * Builds the 8 backdrop pictures of the personal theme (12H-47): abstract art drawn here as SVG (soft blurred shapes and waves),
 * then exported by headless Chromium to WebP: `<code>.webp` 2560x1600 (<= 250 KB) and `<code>-sm.webp` 320x200 for the picker.
 * No outside pictures are used (the repo is public). Run from apps/web:  node scripts/gen-theme-images.mjs
 * To add a picture: add a row to ART below and its code in packages/shared/src/appearance.ts and apps/web/src/lib/appearance.ts.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const OUT = path.join(import.meta.dirname, "../public/themes");
const W = 2560;
const H = 1600;
const MAX_BYTES = 250 * 1024;

/** bg: three gradient stops (top-left to bottom-right); blobs: soft shapes; waves: layers from the bottom edge. */
const ART = {
  "img-binh-minh": { seed: 11, bg: ["#ffe7d6", "#ffc8d8", "#c9b8f5"], blobs: ["#ffd9a8", "#ff9fb8", "#b9a2f2", "#fff3d6"], waves: ["#f6a5c0", "#d9a6f0", "#a8a4f2"] },
  "img-bien": { seed: 23, bg: ["#d6f3fb", "#9edcf0", "#5fb8d6"], blobs: ["#bff1f2", "#4fb0d0", "#7fd6c8", "#e6fbff"], waves: ["#6cc4dc", "#3a9fc4", "#1f7fa8"] },
  "img-rung": { seed: 37, bg: ["#e2f3d8", "#a8d8a8", "#5fa57a"], blobs: ["#d3ecb8", "#7cc08a", "#a9dccb", "#f1fbd9"], waves: ["#7fc08c", "#4f9a70", "#2f7a5c"] },
  "img-hoang-hon": { seed: 41, bg: ["#ffe2b8", "#ff9f7a", "#c85a8a"], blobs: ["#ffd37a", "#ff8a6a", "#e0709a", "#fff0c4"], waves: ["#f08a72", "#d0628e", "#8f4a9a"] },
  "img-suong-mai": { seed: 53, bg: ["#eef2f8", "#d8e0ee", "#bcc8de"], blobs: ["#ffffff", "#c8d4ea", "#e3e8f4", "#d6e6ee"], waves: ["#d0daea", "#b4c2dc", "#9aaccc"] },
  "img-dem": { seed: 67, bg: ["#1c2250", "#2b2f78", "#4b3a8e"], blobs: ["#4a56c0", "#7a5bc8", "#2f8fb8", "#3b3f9a"], waves: ["#2c3490", "#3a2f80", "#241f66"] },
  "img-oai-huong": { seed: 79, bg: ["#f1e8ff", "#d9c6f6", "#b7a1e8"], blobs: ["#e6d4ff", "#b79cee", "#f4c9ea", "#fbf3ff"], waves: ["#c6aef0", "#a58ae0", "#8a72cf"] },
  "img-sa-mac": { seed: 83, bg: ["#fbeed2", "#f0c997", "#d9966a"], blobs: ["#fff1c9", "#eeb27a", "#d98a62", "#fde2b4"], waves: ["#eab27e", "#d08a5c", "#b06a4c"] },
};

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function svg(code, a) {
  const r = rng(a.seed);
  const blobs = a.blobs
    .flatMap((c) => [0, 1].map(() => {
      const cx = Math.round(r() * W);
      const cy = Math.round(r() * H * 0.9);
      const rx = Math.round(380 + r() * 520);
      const ry = Math.round(300 + r() * 420);
      return `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${c}" opacity="${(0.45 + r() * 0.3).toFixed(2)}" transform="rotate(${Math.round(r() * 60 - 30)} ${cx} ${cy})"/>`;
    }))
    .join("");
  const waves = a.waves
    .map((c, i) => {
      const base = H * (0.62 + i * 0.13);
      const amp = 90 + r() * 90;
      const f1 = 1 + r() * 1.2;
      const f2 = 2 + r() * 1.5;
      const p1 = r() * Math.PI * 2;
      const p2 = r() * Math.PI * 2;
      const pts = [];
      for (let x = 0; x <= W; x += 32) {
        const t = (x / W) * Math.PI * 2;
        pts.push(`${x},${(base + Math.sin(t * f1 + p1) * amp + Math.sin(t * f2 + p2) * amp * 0.35).toFixed(1)}`);
      }
      return `<polygon points="0,${H} ${pts.join(" ")} ${W},${H}" fill="${c}" opacity="${(0.5 + i * 0.12).toFixed(2)}"/>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a.bg[0]}"/><stop offset="0.55" stop-color="${a.bg[1]}"/><stop offset="1" stop-color="${a.bg[2]}"/></linearGradient>
<filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="140"/></filter>
<filter id="wave" x="-5%" y="-10%" width="110%" height="120%"><feGaussianBlur stdDeviation="22"/></filter>
</defs>
<rect width="${W}" height="${H}" fill="url(#bg)"/>
<g filter="url(#soft)">${blobs}</g>
<g filter="url(#wave)">${waves}</g>
</svg>`;
}

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent("<canvas id=c></canvas>");
let failed = false;
for (const [code, art] of Object.entries(ART)) {
  const url = "data:image/svg+xml;base64," + Buffer.from(svg(code, art)).toString("base64");
  for (const [suffix, w, h, q] of [["", W, H, [0.92, 0.82, 0.7, 0.58, 0.45]], ["-sm", 320, 200, [0.8]]]) {
    let buf = null;
    for (const quality of q) {
      const b64 = await page.evaluate(async ({ url, w, h, quality }) => {
        const img = new Image();
        img.src = url;
        await img.decode();
        const c = document.getElementById("c");
        c.width = w;
        c.height = h;
        c.getContext("2d").drawImage(img, 0, 0, w, h);
        return c.toDataURL("image/webp", quality).split(",")[1];
      }, { url, w, h, quality });
      buf = Buffer.from(b64, "base64");
      if (suffix || buf.length <= MAX_BYTES) break;
    }
    fs.writeFileSync(path.join(OUT, `${code}${suffix}.webp`), buf);
    if (!suffix && buf.length > MAX_BYTES) failed = true;
    console.log(`${code}${suffix}.webp ${w}x${h} ${Math.round(buf.length / 1024)} KB`);
  }
}
await browser.close();
if (failed) {
  console.error("A picture is over 250 KB: soften its shapes.");
  process.exit(1);
}
