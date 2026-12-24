// Экспорт текущей партии в PGN: заголовки, ходы, оценки движка в комментариях
// ([%eval ...], как на lichess) и NAG-метки для ошибок/бриллиантов.
import type { Classification, MoveMeta, PlyEval } from './analysis';
import { parseFenMeta } from './utils';

/** Стартовая позиция — если FEN первой позиции совпадает, заголовки SetUp/FEN не нужны. */
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Числовые NAG (стандартные шахматные аннотации). */
const NAG: Partial<Record<Classification, string>> = {
  brilliant: '$3',
  inaccuracy: '$6',
  mistake: '$2',
  blunder: '$4',
  miss: '$4',
};

export interface PgnExportInput {
  fens: string[];
  sans: string[];
  headers: Record<string, string>;
  analyses: (PlyEval | undefined)[];
  moveMeta: (MoveMeta | undefined)[];
}

function tag(name: string, value: string): string {
  // В PGN-заголовке двойные кавычки внутри значения недопустимы.
  return `[${name} "${value.replace(/"/g, "'")}"]`;
}

/** Комментарий оценки после хода: [%eval 0.24] или [%eval #3] / [%eval -#2]. */
function evalComment(e: PlyEval | undefined): string | null {
  if (!e) return null;
  if (e.mate !== null) {
    return `[%eval ${e.mate > 0 ? '#' + e.mate : '-#' + Math.abs(e.mate)}]`;
  }
  if (e.cp === null) return null;
  return `[%eval ${(e.cp / 100).toFixed(2)}]`;
}

/** Безопасное имя файла для скачивания PGN: «Белые - Чёрные.pgn» (или с датой). */
export function pgnFileName(headers: Record<string, string>): string {
  const clean = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 60);
  const white = clean(headers.White && headers.White !== '?' ? headers.White : '');
  const black = clean(headers.Black && headers.Black !== '?' ? headers.Black : '');
  const date = (headers.Date ?? '').replace(/\./g, '-').replace(/\?/g, '').trim();
  const parts = [white, black].filter(Boolean);
  const base = parts.length ? parts.join(' - ') : 'chesslens-game';
  return `${date ? `${date} ` : ''}${base}.pgn`;
}

/** Собирает PGN текущей партии (заголовки + ходы + оценки, если анализ есть). */
export function buildPgn(input: PgnExportInput): string {
  const { fens, sans, headers, analyses, moveMeta } = input;
  const result = headers.Result && headers.Result !== '?' ? headers.Result : '*';
  const startFen = fens[0] ?? START_FEN;
  const customStart = startFen !== START_FEN;

  // Семь обязательных тегов (Seven Tag Roster) идут первыми и в фиксированном порядке.
  const defaults: Record<string, string> = {
    Event: 'ChessLens',
    Site: 'ChessLens',
    Date: '????.??.??',
    Round: '?',
    White: 'Белые',
    Black: 'Чёрные',
  };
  const order = ['Event', 'Site', 'Date', 'Round', 'White', 'Black', 'Result'];
  const lines: string[] = [];
  const used = new Set<string>();
  for (const name of order) {
    const raw = name === 'Result' ? result : headers[name];
    const value = raw && raw !== '?' ? raw : (defaults[name] ?? result);
    lines.push(tag(name, value));
    used.add(name);
  }
  // Остальные заголовки из исходного PGN — после обязательных.
  for (const [name, value] of Object.entries(headers)) {
    if (used.has(name) || name === 'SetUp' || name === 'FEN' || !value) continue;
    lines.push(tag(name, value));
  }
  // Нестандартная начальная позиция (FEN-задача) — SetUp + FEN.
  if (customStart) {
    lines.push(tag('SetUp', '1'));
    lines.push(tag('FEN', startFen));
  }

  // Текст ходов: «номер. ход», «номер... ход» для старта с чёрных, NAG и eval.
  const { isWhitePly, moveNo, startTurn } = parseFenMeta(fens);
  const tokens: string[] = [];
  for (let p = 1; p <= sans.length; p++) {
    let tok = '';
    if (isWhitePly(p)) tok += `${moveNo(p)}. `;
    else if (p === 1 && startTurn === 'b') tok += `${moveNo(p)}... `;
    tok += sans[p - 1];
    const meta = moveMeta[p - 1];
    if (meta && NAG[meta.classification]) tok += ` ${NAG[meta.classification]}`;
    const ev = evalComment(analyses[p]);
    if (ev) tok += ` { ${ev} }`;
    tokens.push(tok);
  }
  tokens.push(result);

  // Переносы строк по ~80 символов (стандартная ширина PGN).
  const body: string[] = [];
  let cur = '';
  for (const t of tokens) {
    if (cur && cur.length + 1 + t.length > 80) {
      body.push(cur);
      cur = t;
    } else {
      cur = cur ? `${cur} ${t}` : t;
    }
  }
  if (cur) body.push(cur);

  return [...lines, '', ...body].join('\n') + '\n';
}
