// Генератор растровых PWA-иконок из процедурного рисунка (без внешних зависимостей).
// Рисуем стилизованную шахматную доску со скруглёнными углами и запускаем PNG-энкодер
// на встроенном zlib. Запуск: node scripts/generate-icons.js
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

// ---------- PNG-энкодер (RGBA, 8-bit, filter None) ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  // raw scanlines: каждый ряд = 1 байт фильтра (0) + RGBA пиксели
  const raw = Buffer.alloc(height * (1 + width * 4));
  let p = 0;
  for (let y = 0; y < height; y++) {
    raw[p++] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      raw[p++] = rgba[i];
      raw[p++] = rgba[i + 1];
      raw[p++] = rgba[i + 2];
      raw[p++] = rgba[i + 3];
    }
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- Дизайн иконки ----------

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

const BG = hexToRgb('#0b0d11');
const CELL_LIGHT = hexToRgb('#10b981'); // emerald-500
const CELL_DARK = hexToRgb('#065f46'); // emerald-900

function drawIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const radius = Math.round(size * 0.18); // скругление углов
  const boardPad = Math.round(size * 0.18); // поля вокруг доски
  const boardSize = size - boardPad * 2;
  const cells = 8;
  const cellPx = boardSize / cells;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      // Скруглённые углы: вне радиуса — прозрачно.
      let alpha = 255;
      const inCornerRounding =
        (x < radius && y < radius) ||
        (x >= size - radius && y < radius) ||
        (x < radius && y >= size - radius) ||
        (x >= size - radius && y >= size - radius);
      if (inCornerRounding) {
        const cx = x < radius ? radius : size - radius;
        const cy = y < radius ? radius : size - radius;
        const dist = Math.hypot(x - cx, y - cy);
        if (dist > radius) {
          rgba[i] = 0;
          rgba[i + 1] = 0;
          rgba[i + 2] = 0;
          rgba[i + 3] = 0;
          continue;
        }
      }

      let rgb = BG;
      const inBoard = x >= boardPad && x < boardPad + boardSize && y >= boardPad && y < boardPad + boardSize;
      if (inBoard) {
        const col = Math.floor((x - boardPad) / cellPx);
        const row = Math.floor((y - boardPad) / cellPx);
        rgb = (col + row) % 2 === 0 ? CELL_LIGHT : CELL_DARK;
      }
      rgba[i] = rgb[0];
      rgba[i + 1] = rgb[1];
      rgba[i + 2] = rgb[2];
      rgba[i + 3] = alpha;
    }
  }
  return encodePng(size, size, rgba);
}

// ---------- Генерация файлов ----------

const outDir = path.join(__dirname, '..', 'public');
const targets = [
  { file: 'icon-192.png', size: 192 },
  { file: 'icon-512.png', size: 512 },
  { file: 'icon-maskable-512.png', size: 512 },
];

for (const t of targets) {
  const buf = drawIcon(t.size);
  fs.writeFileSync(path.join(outDir, t.file), buf);
  console.log(`Generated ${t.file} (${buf.length} bytes)`);
}
console.log('Done.');
