// Компиляция самодостаточного TS-воркера инференса Pawn в статический JS.
// Turbopack не бандлит TS-воркеры (new Worker(new URL(...)) выгружает .ts как
// media-ассет), поэтому воркер — единый файл без импортов/экспортов, который
// tsc компилирует в public/models/pawn/pawn.worker.js.
// Запуск: node scripts/build-pawn-worker.js (вызывается из `npm run build`).
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const src = path.join(root, 'src', 'lib', 'engine', 'pawn.worker.ts');
const outDir = path.join(root, 'public', 'models', 'pawn');
const outFile = path.join(outDir, 'pawn.worker.js');

if (!fs.existsSync(src)) {
  console.error('Нет исходника воркера: src/lib/engine/pawn.worker.ts');
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });

// Единый файл без import/export: tsc просто стирает типы.
execSync(
  `npx tsc "${src}" --outDir "${outDir}" --module commonjs --target ES2020 --skipLibCheck --strict`,
  { cwd: root, stdio: 'inherit' },
);

if (!fs.existsSync(outFile)) {
  console.error('tsc не сгенерировал pawn.worker.js');
  process.exit(1);
}

const size = fs.statSync(outFile).size;
console.log(`Собран воркер Pawn: public/models/pawn/pawn.worker.js (${(size / 1024).toFixed(1)} КБ)`);
