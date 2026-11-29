// Общие утилиты для работы с шахматами: значения фигур, конвертация UCI→SAN, парсинг FEN и т.д.
import { Chess } from 'chess.js';

/** Стоимость фигур в сантипешках (используется для materialDiff и sacrificeSeverity). */
export const PIECE_VALUE: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

/**
 * Вычисляет разницу материала между белыми и чёрными в сантипешках.
 * Положительное значение = перевес белых.
 */
export function materialDiff(fen: string): number {
  try {
    const board = new Chess(fen).board();
    let diff = 0;
    for (const row of board) {
      for (const sq of row) {
        if (!sq) continue;
        diff += (sq.color === 'w' ? 1 : -1) * (PIECE_VALUE[sq.type] ?? 0);
      }
    }
    return diff;
  } catch {
    return 0;
  }
}

/** Переводит PV из UCI в SAN (насколько получается). */
export function uciToSan(fen: string, pvUci: string[]): string[] {
  if (!pvUci.length) return [];
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const uci of pvUci.slice(0, 6)) {
    if (uci.length < 4) break;
    try {
      const mv = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4, 5) || undefined });
      if (!mv) break;
      out.push(mv.san);
    } catch {
      break;
    }
  }
  return out;
}

// ---------- Парсинг FEN ----------

/** Результат парсинга первого FEN позиции. */
export interface FenParse {
  /** 'w' или 'b' — чей ход в начальной позиции. */
  startTurn: 'w' | 'b';
  /** Начальный номер хода (обычно 1). */
  startMoveNo: number;
  /** true, если полуход с номером p — ход белых. */
  isWhitePly: (p: number) => boolean;
  /** Номер хода для полухода p (1-based). */
  moveNo: (p: number) => number;
}

/**
 * Распарсить FEN первой позиции партии и создать хелперы для определения
 * стороны и номера хода по номеру полухода (p = 1, 2, 3…).
 * Работает корректно и для стандартных партий, и для FEN-задач.
 */
export function parseFenMeta(fens: string[]): FenParse {
  const startTurn: 'w' | 'b' = fens[0]?.split(' ')[1] === 'b' ? 'b' : 'w';
  const parsedNo = parseInt(fens[0]?.split(' ')[5] ?? '1', 10);
  const startMoveNo = Number.isFinite(parsedNo) && parsedNo > 0 ? parsedNo : 1;

  const isWhitePly = (p: number) => (startTurn === 'w' ? p % 2 === 1 : p % 2 === 0);
  const moveNo = (p: number) =>
    startMoveNo + (startTurn === 'w' ? Math.floor((p - 1) / 2) : Math.floor(p / 2));

  return { startTurn, startMoveNo, isWhitePly, moveNo };
}
