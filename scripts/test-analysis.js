// Тесты ядра анализа: классификация ходов (упущенный мат, cpLoss, реализованный мат).
// Компилирует analysis.ts/openings.ts через tsc во временную папку и запускает проверки.
// Запуск: npm run test
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
// Собираем внутри проекта, чтобы require('chess.js') находил node_modules.
const outDir = path.join(root, '.test-build');

try {
  execSync(
    `npx tsc src/lib/chess/analysis.ts src/lib/chess/openings.ts src/lib/chess/pgn.ts --outDir "${outDir}" --module commonjs --target ES2020 --esModuleInterop --skipLibCheck --moduleResolution node --strict false`,
    { cwd: root, stdio: 'inherit' },
  );

  const { buildMoveMeta } = require(path.join(outDir, 'analysis.js'));
  const { buildPgn } = require(path.join(outDir, 'pgn.js'));
  const { Chess } = require('chess.js');

  let pass = 0;
  let fail = 0;
  const check = (name, cond, extra) => {
    if (cond) {
      pass++;
      console.log('OK  ', name);
    } else {
      fail++;
      console.log('FAIL', name, extra ?? '');
    }
  };

  // 1. Упущенный мат: был мат в 1, после хода мата нет (mateAfter === null).
  {
    const fens = [
      '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
      '6k1/5ppp/8/8/8/8/5PPP/6KR b - - 1 1',
    ];
    const analyses = [
      { cp: null, mate: 1, bestUci: 'a1a8', pvUci: ['a1a8'], pvSan: ['Ra8#'], depth: 10, nodes: 1, timeMs: 1 },
      { cp: 0, mate: null, bestUci: null, pvUci: [], pvSan: [], depth: 10, nodes: 1, timeMs: 1 },
    ];
    const meta = buildMoveMeta({ fens, sans: ['Kh1'], analyses, ply: 1, opening: null });
    check('miss: упущенный мат при mateAfter=null', meta && meta.classification === 'miss', meta && meta.classification);
  }

  // 2. cpLoss не отрицательный, если ход улучшил позицию.
  {
    const fens = [
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
    ];
    const analyses = [
      { cp: 0, mate: null, bestUci: 'e2e4', pvUci: ['e2e4'], pvSan: ['e4'], depth: 10, nodes: 1, timeMs: 1 },
      { cp: 50, mate: null, bestUci: null, pvUci: [], pvSan: [], depth: 10, nodes: 1, timeMs: 1 },
    ];
    const meta = buildMoveMeta({ fens, sans: ['e4'], analyses, ply: 1, opening: null });
    check('cpLoss >= 0 при улучшении', meta && (meta.cpLoss === null || meta.cpLoss >= 0), meta && meta.cpLoss);
  }

  // 3. Мат реализован: не должен классифицироваться как miss.
  {
    const fens = [
      '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
      'R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 1 1',
    ];
    const analyses = [
      { cp: null, mate: 1, bestUci: 'a1a8', pvUci: ['a1a8'], pvSan: ['Ra8#'], depth: 10, nodes: 1, timeMs: 1 },
      { cp: null, mate: 1, bestUci: null, pvUci: [], pvSan: [], depth: 10, nodes: 1, timeMs: 1 },
    ];
    const meta = buildMoveMeta({ fens, sans: ['Ra8#'], analyses, ply: 1, opening: null });
    check('мат реализован (не miss)', meta && meta.classification !== 'miss', meta && meta.classification);
  }

  // 4. PGN-экспорт: стандартная партия (заголовки, ходы, результат).
  {
    const fens = [
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
      'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2',
    ];
    const pgn = buildPgn({
      fens,
      sans: ['e4', 'e5', 'Nf3'],
      headers: { White: 'Иван', Black: 'Пётр', Result: '1-0' },
      analyses: [],
      moveMeta: [],
    });
    check('pgn: заголовки и ходы', pgn.includes('[White "Иван"]') && pgn.includes('1. e4 e5 2. Nf3 1-0'));
    check('pgn: Result берётся из headers', pgn.includes('[Result "1-0"]'));
  }

  // 5. PGN-экспорт: FEN-старт с чёрных (SetUp/FEN, «2... Nf3» — ход №2 по FEN).
  {
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2';
    const pgn = buildPgn({
      fens: [fen, 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2'],
      sans: ['Nf3'],
      headers: {},
      analyses: [],
      moveMeta: [],
    });
    check('pgn: FEN-старт — SetUp/FEN и «2... Nf3»', pgn.includes('[SetUp "1"]') && pgn.includes('[FEN "') && pgn.includes('2... Nf3'));
  }

  // 6. PGN-экспорт: eval-комментарии и NAG-метки (blunder → $4, [%eval #3]).
  //    Оценка в комментарии относится к позиции ПОСЛЕ хода: analyses[p].
  {
    const fens = [
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
    ];
    const analyses = [
      undefined,
      { cp: 24, mate: null, bestUci: 'e2e4', pvUci: [], pvSan: [], depth: 10, nodes: 1, timeMs: 1 },
      { cp: null, mate: 3, bestUci: null, pvUci: [], pvSan: [], depth: 10, nodes: 1, timeMs: 1 },
    ];
    const moveMeta = [
      { classification: 'blunder', winLoss: 20, cpLoss: 200, comment: '', bestSan: null, accuracy: 40 },
      undefined,
    ];
    const pgn = buildPgn({ fens, sans: ['e4', 'e5'], headers: {}, analyses, moveMeta });
    check('pgn: eval-комментарий cp', pgn.includes('{ [%eval 0.24] }'));
    check('pgn: eval-комментарий мат', pgn.includes('{ [%eval #3] }'));
    check('pgn: NAG blunder $4', pgn.includes('$4'));
  }

  // 7. Round-trip: сгенерированный PGN парсится chess.js и даёт те же ходы.
  {
    const fens = [
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
    ];
    const pgn = buildPgn({ fens, sans: ['e4', 'e5'], headers: { Result: '*' }, analyses: [], moveMeta: [] });
    const c = new Chess();
    c.loadPgn(pgn);
    check('pgn: round-trip через chess.js', c.history().join(' ') === 'e4 e5');
  }

  // 8. Имя файла PGN: игроки и дата, опасные символы вычищаются.
  {
    const { pgnFileName } = require(path.join(outDir, 'pgn.js'));
    check(
      'pgnFileName: игроки и дата',
      pgnFileName({ White: 'Иван', Black: 'Пётр', Date: '1851.06.21' }) === '1851-06-21 Иван - Пётр.pgn',
      pgnFileName({ White: 'Иван', Black: 'Пётр', Date: '1851.06.21' }),
    );
    check(
      'pgnFileName: без заголовков',
      pgnFileName({}).endsWith('chesslens-game.pgn'),
      pgnFileName({}),
    );
    check(
      'pgnFileName: опасные символы вычищены',
      !/[\\/:*?"<>|]/.test(pgnFileName({ White: 'a/b:c*', Black: 'd?e' })),
      pgnFileName({ White: 'a/b:c*', Black: 'd?e' }),
    );
  }

  console.log(`\nИтог: ${pass} ok, ${fail} fail`);
  process.exitCode = fail ? 1 : 0;
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
