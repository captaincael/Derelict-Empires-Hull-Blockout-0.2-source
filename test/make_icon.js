// Draws icon.png (256x256) and icon.ico (PNG inside): a faceted hull with square sockets. node test/make_icon.js
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const N = 256, px = Buffer.alloc(N * N * 4);
const put = (x, y, [r, g, b], a = 255) => {
  if (x < 0 || y < 0 || x >= N || y >= N) return;
  const i = (y * N + x) * 4, A = a / 255, B = px[i + 3] / 255, o = A + B * (1 - A);
  for (const [k, c] of [[0, r], [1, g], [2, b]]) px[i + k] = o ? (c * A + px[i + k] * B * (1 - A)) / o : 0;
  px[i + 3] = o * 255;
};
const rrect = (x0, y0, w, h, rad, col, a) => {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    const dx = Math.max(x0 + rad - x, 0, x - (x0 + w - 1 - rad)), dy = Math.max(y0 + rad - y, 0, y - (y0 + h - 1 - rad));
    const d = Math.hypot(dx, dy); if (d <= rad) put(x, y, col, a * Math.min(1, rad - d + 0.5));
  }
};
// Filled polygon (even-odd), 4x supersampled edges.
const poly = (pts, col) => {
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let cov = 0;
    for (const [sx, sy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
      const X = x + sx, Y = y + sy; let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i], [xj, yj] = pts[j];
        if ((yi > Y) !== (yj > Y) && X < ((xj - xi) * (Y - yi)) / (yj - yi) + xi) inside = !inside;
      }
      cov += inside ? 0.25 : 0;
    }
    if (cov) put(x, y, col, 255 * cov);
  }
};
const disc = (cx, cy, r, col) => { for (let y = cy - r - 1; y <= cy + r + 1; y++) for (let x = cx - r - 1; x <= cx + r + 1; x++) { const d = Math.hypot(x - cx, y - cy); if (d <= r + 0.5) put(x, y, col, 255 * Math.min(1, r + 0.5 - d)); } };
rrect(8, 8, 240, 240, 44, [27, 27, 27], 255);
// A faceted hull in three-quarter view: top, side and underside bands, nose to the right.
poly([[30, 120], [92, 92], [176, 96], [232, 126], [176, 122], [92, 120]], [150, 160, 172]);
poly([[30, 120], [92, 120], [176, 122], [232, 126], [176, 150], [92, 156], [30, 142]], [104, 114, 128]);
poly([[30, 142], [92, 156], [176, 150], [232, 126], [170, 178], [96, 184], [40, 162]], [70, 78, 90]);
poly([[100, 94], [150, 95], [146, 70], [110, 70]], [124, 134, 148]);
// Square sockets (gold) and an arc fan.
const sq = (x, y, r, col) => poly([[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]], col);
for (const [x, y, r] of [[128, 64, 9], [190, 132, 7], [70, 132, 7]]) { sq(x, y, r + 3, [30, 30, 30]); sq(x, y, r, [217, 146, 15]); }
poly([[128, 60], [70, 24], [186, 24]], [90, 162, 255]);
sq(128, 64, 9, [217, 146, 15]);
const crc = (b) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6;
const raw = Buffer.alloc(N * (N * 4 + 1)); for (let y = 0; y < N; y++) px.copy(raw, y * (N * 4 + 1) + 1, y * N * 4, (y + 1) * N * 4);
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
const root = path.join(__dirname, "..");
fs.writeFileSync(path.join(root, "icon.png"), png);
const head = Buffer.alloc(22); head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12); head.writeUInt32LE(png.length, 14); head.writeUInt32LE(22, 18);
fs.writeFileSync(path.join(root, "icon.ico"), Buffer.concat([head, png]));
console.log("icon.png, icon.ico written");
