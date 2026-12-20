// Менеджер движка Pawn (нейросеть 0.94M параметров, работает в браузере).
// Интерфейс совместим со StockfishEngine: та же очередь запросов и тот же
// формат результата, поэтому хранилище анализа не знает, какой движок выбран.
//
// Инференс выполняется в отдельном воркере public/models/pawn/pawn.worker.js
// (компилируется из src/lib/engine/pawn.worker.ts скриптом build-pawn-worker.js).
// Модель видит только текущую позицию и играет одним forward pass (без поиска),
// поэтому depth = 1, а оценка — вероятность победы, переведённая в сантипешки.
import { Chess } from 'chess.js';
import type { EngineResult } from './engine';

/** Папка с весами модели и воркером (public/models/pawn). */
const MODEL_BASE = '/models/pawn';
/** Таймаут загрузки весов: ~2 МБ по сети. */
const LOAD_TIMEOUT_MS = 60000;

/**
 * Обратное преобразование: вероятность победы -> сантипешки (кривая lichess,
 * та же константа 0.00368208, что и в analysis.ts).
 */
export function winProbToCp(winProb: number): number {
  const p = Math.min(1 - 1e-6, Math.max(1e-6, winProb));
  const cp = Math.log(p / (1 - p)) / 0.00368208;
  return Math.max(-4000, Math.min(4000, cp));
}

interface PendingRequest {
  resolve: (r: EngineResult) => void;
  reject: (e: Error) => void;
  /** FEN позиции, к которой относится запрос (нужен для конвертации результата). */
  fen: string;
}

class PawnEngine {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private pending = new Map<number, PendingRequest>();
  private nextId = 1;
  private active = false;

  getStatus(): 'off' | 'loading' | 'ready' {
    if (this.active) return 'loading';
    if (this.readyPromise) return 'ready';
    return 'off';
  }

  ensureReady(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = new Promise<void>((resolve, reject) => {
      let settled = false;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      let w: Worker;
      try {
        w = new Worker(`${MODEL_BASE}/pawn.worker.js`);
      } catch {
        reject(new Error('Не удалось запустить воркер движка Pawn'));
        return;
      }
      this.worker = w;
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        if (timeout) clearTimeout(timeout);
        this.disposeWorker(w);
        reject(err);
      };
      timeout = setTimeout(() => fail(new Error('Движок Pawn не отвечает')), LOAD_TIMEOUT_MS);
      w.onmessage = (e: MessageEvent) => {
        const msg = e.data as { type?: string; id?: number; message?: string };
        if (!msg || typeof msg.type !== 'string') return;
        if (msg.type === 'ready') {
          if (settled) return;
          settled = true;
          if (timeout) clearTimeout(timeout);
          resolve();
          return;
        }
        this.handleMessage(msg);
      };
      w.onerror = () => fail(new Error('Не удалось загрузить модель Pawn'));
      w.postMessage({ type: 'preload', baseUrl: MODEL_BASE });
    });
    this.readyPromise.catch(() => {
      this.readyPromise = null;
    });
    return this.readyPromise;
  }

  private handleMessage(msg: { type?: string; id?: number; message?: string; bestUci?: string | null; winProb?: number; timeMs?: number }): void {
    const id = msg.id ?? 0;
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    this.active = false;
    if (msg.type === 'error') {
      pending.reject(new Error(msg.message ?? 'Ошибка движка Pawn'));
      return;
    }
    if (msg.type === 'result') {
      pending.resolve(this.toResult(pending.fen, msg));
    }
  }

  /** Собирает EngineResult из ответа модели: cp из вероятности победы + детект мата. */
  private toResult(
    fen: string,
    msg: { bestUci?: string | null; winProb?: number; timeMs?: number },
  ): EngineResult {
    const bestUci = msg.bestUci && msg.bestUci.length >= 4 ? msg.bestUci : null;
    const winProb = typeof msg.winProb === 'number' ? msg.winProb : 0.5;
    const timeMs = typeof msg.timeMs === 'number' ? msg.timeMs : 0;
    const turn: 'w' | 'b' = fen.split(' ')[1] === 'b' ? 'b' : 'w';
    const sign = turn === 'w' ? 1 : -1;

    // Вероятность победы ходящей стороны -> сантипешки -> перспектива белых.
    const cp = winProbToCp(winProb) * sign;

    // Нейросеть не считает мат, но если лучший ход матует — фиксируем это.
    let mate: number | null = null;
    if (bestUci) {
      try {
        const chess = new Chess(fen);
        chess.move({
          from: bestUci.slice(0, 2),
          to: bestUci.slice(2, 4),
          promotion: bestUci.slice(4, 5) || undefined,
        });
        if (chess.isCheckmate()) mate = turn === 'w' ? 1 : -1;
      } catch {
        mate = null;
      }
    }

    return {
      cp,
      mate,
      bestUci,
      pvUci: bestUci ? [bestUci] : [],
      depth: 1,
      nodes: 1,
      timeMs,
    };
  }

  /** Оценивает позицию: лучший ход нейросети + вероятность победы. */
  evalPosition(fen: string, _depth: number): Promise<EngineResult> {
    const run = () =>
      this.ensureReady().then(
        () =>
          new Promise<EngineResult>((resolve, reject) => {
            if (!this.worker) {
              reject(new Error('Движок Pawn не инициализирован'));
              return;
            }
            const legal = legalMovesUci(fen);
            if (legal.length === 0) {
              // Позиция конечна — движок не нужен.
              resolve({ cp: 0, mate: null, bestUci: null, pvUci: [], depth: 0, nodes: 0, timeMs: 0 });
              return;
            }
            const id = this.nextId++;
            this.active = true;
            this.pending.set(id, { resolve, reject, fen });
            this.worker.postMessage({ type: 'eval', id, fen, legal });
          }),
      );
    const chained = this.queue.then(run, run);
    this.queue = chained.catch(() => undefined);
    return chained;
  }

  /**
   * Останов не требуется: один forward pass занимает десятки миллисекунд,
   * а отмену длинного анализа хранилище обрабатывает собственным токеном.
   */
  stop(): void {
    // Намеренно пусто.
  }

  isBusy(): boolean {
    return this.active;
  }

  private disposeWorker(w: Worker): void {
    try {
      w.terminate();
    } catch {
      // игнорируем
    }
    if (this.worker === w) this.worker = null;
    for (const pending of this.pending.values()) {
      pending.reject(new Error('Движок Pawn остановлен'));
    }
    this.pending.clear();
    this.active = false;
  }
}

/** Легальные ходы в UCI; превращения кроме ферзя модель не поддерживает. */
function legalMovesUci(fen: string): string[] {
  try {
    const chess = new Chess(fen);
    return chess
      .moves({ verbose: true })
      .filter((m) => !m.promotion || m.promotion === 'q')
      .map((m) => `${m.from}${m.to}${m.promotion ?? ''}`);
  } catch {
    return [];
  }
}

export const pawnEngine = new PawnEngine();
