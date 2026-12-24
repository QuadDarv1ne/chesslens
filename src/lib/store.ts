// Хранилище состояния анализа партии (Zustand).
'use client';

import { create } from 'zustand';
import { Chess } from 'chess.js';
import { engine } from '@/lib/engine/engine';
import { pawnEngine } from '@/lib/engine/pawn-engine';
import {
  buildMoveMeta,
  computeSummary,
  findOpening,
  syntheticEval,
  GameSummary,
  MoveMeta,
  PlyEval,
} from '@/lib/chess/analysis';
import { uciToSan } from '@/lib/chess/utils';

export type EngineUiStatus = 'off' | 'loading' | 'ready' | 'analyzing';

/** Доступные движки анализа: Stockfish (поиск) и Pawn (нейросеть, 1 проход). */
export type EngineKind = 'stockfish' | 'pawn';

/** Общий контракт движка для хранилища анализа. */
interface AnalysisEngine {
  ensureReady(): Promise<void>;
  evalPosition(fen: string, depth: number): Promise<import('@/lib/engine/engine').EngineResult>;
  stop(): void;
}

const ENGINES: Record<EngineKind, AnalysisEngine> = {
  stockfish: engine,
  pawn: pawnEngine,
};

interface AnalysisStore {
  // Данные партии
  fens: string[];
  sans: string[];
  fromTos: { from: string; to: string }[];
  headers: Record<string, string>;
  opening: string | null;
  openingPrefixLen: number;

  // Результаты анализа
  analyses: (PlyEval | undefined)[];
  moveMeta: (MoveMeta | undefined)[];
  summary: GameSummary | null;
  /** true, когда текущая партия была загружена из «Моих партий» с восстановленным анализом. */
  analyzed: boolean;
  /** PGN текущей партии (если загружена из PGN/FEN — null для FEN-задач). */
  sourcePgn: string | null;

  // UI-состояние
  currentPly: number; // 0 — начальная позиция, fens.length - 1 — последняя
  orientation: 'white' | 'black';
  engineKind: EngineKind;
  engineStatus: EngineUiStatus;
  depth: number;
  analyzing: boolean;
  progressDone: number;
  progressTotal: number;
  error: string | null;

  // Действия
  loadFromPgn: (pgn: string) => boolean;
  loadSavedGame: (game: { pgn: string; analysis: string | null }) => boolean;
  loadFen: (fen: string) => boolean;
  goTo: (ply: number) => void;
  goToStart: () => void;
  goToEnd: () => void;
  step: (delta: number) => void;
  /** Переход к следующей/предыдущей значимой ошибке (зевок, ошибка, упущенный мат, бриллиант). */
  jumpToMistake: (dir: 1 | -1) => void;
  flip: () => void;
  addMove: (from: string, to: string, promotion?: string) => boolean;
  setDepth: (d: number) => void;
  setEngineKind: (kind: EngineKind) => void;
  startAnalysis: (depth?: number, fromPly?: number) => void;
  stopAnalysis: () => void;
  deepenCurrent: () => void;
  clearError: () => void;
}

// Токен для отмены анализа: любое изменение партии делает прошлый цикл неактуальным.
let runToken = 0;

function computeOpeningMeta(sans: string[]) {
  const m = findOpening(sans);
  return { opening: m?.name ?? null, openingPrefixLen: m?.prefixLen ?? 0 };
}

export const useAnalysisStore = create<AnalysisStore>((set, get) => ({
  fens: [new Chess().fen()],
  sans: [],
  fromTos: [],
  headers: {},
  opening: null,
  openingPrefixLen: 0,
  analyses: [],
  moveMeta: [],
  summary: null,
  analyzed: false,
  sourcePgn: null,
  currentPly: 0,
  orientation: 'white',
  engineKind: 'stockfish',
  engineStatus: 'off',
  depth: 12,
  analyzing: false,
  progressDone: 0,
  progressTotal: 0,
  error: null,

  loadFromPgn: (pgn) => {
    let chess: Chess;
    try {
      chess = new Chess();
      chess.loadPgn(pgn.trim());
    } catch (e) {
      set({ error: e instanceof Error ? e.message.replace(/^Invalid /, 'Ошибка PGN: ') : 'Не удалось разобрать PGN' });
      return false;
    }
    const history = chess.history({ verbose: true });
    if (history.length === 0) {
      set({ error: 'В PGN нет ходов' });
      return false;
    }
    const startFen = history[0].before;
    const fens = [startFen, ...history.map((h) => h.after)];
    const sans = history.map((h) => h.san);
    const fromTos = history.map((h) => ({ from: h.from, to: h.to }));
    const openingMeta = computeOpeningMeta(sans);
    const headers = chess.getHeaders();
    runToken++;
    set({
      fens,
      sans,
      fromTos,
      headers,
      ...openingMeta,
      analyses: new Array(fens.length),
      moveMeta: new Array(sans.length),
      summary: null,
      analyzed: false,
      sourcePgn: pgn.trim(),
      currentPly: 0,
      analyzing: false,
      progressDone: 0,
      progressTotal: 0,
      error: null,
    });
    get().startAnalysis();
    return true;
  },

  // Загрузка сохранённой партии: PGN + сохранённый анализ (мгновенный просмотр
  // без повторного прогона движка). Если анализа нет — анализируем как обычно.
  loadSavedGame: (game) => {
    if (!loadFromPgnSilent(get, set, game.pgn)) return false;
    const { fens, sans } = get();
    if (game.analysis) {
      try {
        const saved = JSON.parse(game.analysis) as {
          analyses?: (PlyEval | null)[];
          moveMeta?: (MoveMeta | null)[];
          summary?: GameSummary | null;
        };
        // Восстанавливаем только то, что совпадает по длине с этой партией.
        const analyses = Array.isArray(saved.analyses) && saved.analyses.length === fens.length
          ? saved.analyses.map((a) => a ?? undefined)
          : new Array(fens.length).fill(undefined);
        const moveMeta = Array.isArray(saved.moveMeta) && saved.moveMeta.length === sans.length
          ? saved.moveMeta.map((m) => m ?? undefined)
          : new Array(sans.length).fill(undefined);
        const complete = analyses.every((a) => !!a);
        set({ analyses, moveMeta, summary: saved.summary ?? null, analyzed: true });
        if (!complete) get().startAnalysis();
        return true;
      } catch {
        // Битый JSON — анализируем заново.
      }
    }
    get().startAnalysis();
    return true;
  },

  loadFen: (fen) => {
    try {
      new Chess(fen);
    } catch {
      set({ error: 'Некорректный FEN' });
      return false;
    }
    runToken++;
    set({
      fens: [fen],
      sans: [],
      fromTos: [],
      headers: {},
      opening: null,
      openingPrefixLen: 0,
      analyses: [undefined],
      moveMeta: [],
      summary: null,
      analyzed: false,
      sourcePgn: null,
      currentPly: 0,
      analyzing: false,
      progressDone: 0,
      progressTotal: 0,
      error: null,
    });
    get().startAnalysis();
    return true;
  },

  goTo: (ply) => {
    const { fens } = get();
    const clamped = Math.max(0, Math.min(fens.length - 1, ply));
    set({ currentPly: clamped });
  },
  goToStart: () => set({ currentPly: 0 }),
  goToEnd: () => set({ currentPly: Math.max(0, get().fens.length - 1) }),
  step: (delta) => {
    const { currentPly, fens } = get();
    const next = Math.max(0, Math.min(fens.length - 1, currentPly + delta));
    set({ currentPly: next });
  },
  jumpToMistake: (dir) => {
    const { currentPly, moveMeta, sans } = get();
    // Значимые события: те же, что отмечаются точками на графике оценки.
    const marked = (i: number) => {
      const c = moveMeta[i]?.classification;
      return c === 'blunder' || c === 'mistake' || c === 'miss' || c === 'brilliant';
    };
    // Текущая позиция соответствует полуходу currentPly (ходу № currentPly).
    for (let p = currentPly + dir; p >= 1 && p <= sans.length; p += dir) {
      if (marked(p - 1)) {
        set({ currentPly: p });
        return;
      }
    }
  },
  flip: () => set({ orientation: get().orientation === 'white' ? 'black' : 'white' }),

  addMove: (from, to, promotion) => {
    const { fens, sans, fromTos, currentPly, analyses, moveMeta, headers, openingPrefixLen, opening } = get();
    // Если мы не в конце партии — обрезаем дальнейшие ходы (вариация поверх).
    const truncated = currentPly < fens.length - 1;
    const baseFen = fens[currentPly];
    let chess: Chess;
    try {
      chess = new Chess(baseFen);
    } catch {
      return false;
    }
    let move;
    try {
      move = chess.move({ from, to, promotion: promotion || 'q' });
    } catch {
      return false;
    }
    if (!move) return false;

    const newFens = (truncated ? fens.slice(0, currentPly + 1) : fens).concat(move.after);
    const newSans = (truncated ? sans.slice(0, currentPly) : sans).concat(move.san);
    const newFromTos = (truncated ? fromTos.slice(0, currentPly) : fromTos).concat({ from: move.from, to: move.to });
    const newAnalyses = (truncated ? analyses.slice(0, currentPly + 1) : analyses).concat(undefined);
    const newMeta = (truncated ? moveMeta.slice(0, currentPly) : moveMeta).concat(undefined);

    // Пересчитываем дебют, если добавленные ходы попадают в теорию.
    let openingMeta = { opening, openingPrefixLen };
    if (newSans.length <= 12) {
      openingMeta = computeOpeningMeta(newSans);
    }

    runToken++;
    set({
      fens: newFens,
      sans: newSans,
      fromTos: newFromTos,
      analyses: newAnalyses,
      moveMeta: newMeta,
      headers,
      ...openingMeta,
      // Партия изменена вручную — сохранённый PGN больше не соответствует.
      sourcePgn: null,
      currentPly: newFens.length - 1,
      summary: null,
      analyzing: false,
      progressDone: 0,
      progressTotal: 0,
    });
    // Анализируем только новые позиции (начиная с позиции перед добавленным ходом).
    get().startAnalysis(undefined, currentPly);
    return true;
  },

  setDepth: (d) => {
    const state = get();
    if (state.depth === d) return;
    // Для нейросети глубина не применяется — просто запоминаем значение.
    if (state.engineKind === 'pawn') {
      set({ depth: d });
      return;
    }
    // Если партия уже проанализирована (или анализ шёл), оценки получены на
    // старой глубине — пересчитываем партию на новой, чтобы на экране не
    // оставались данные с прежней глубины.
    const wasAnalyzed = state.analyzing || state.analyses.some(Boolean);
    set({ depth: d });
    if (wasAnalyzed) get().startAnalysis(d);
  },

  setEngineKind: (kind) => {
    const state = get();
    if (state.engineKind === kind) return;
    // Отменяем текущий анализ и останавливаем старый движок: его результаты
    // больше не должны попадать в состояние, где выбран другой движок.
    runToken++;
    ENGINES[state.engineKind].stop();
    // Была ли партия уже проанализирована (или анализ шёл) — тогда после
    // переключения нужно пересчитать её новым движком, иначе на экране
    // останутся оценки предыдущего движка.
    const wasAnalyzed = state.analyzing || state.analyses.some(Boolean);
    set({
      engineKind: kind,
      analyzing: false,
      engineStatus: 'off',
      progressDone: 0,
      progressTotal: 0,
      analyses: new Array(state.fens.length).fill(undefined),
      moveMeta: new Array(state.sans.length).fill(undefined),
      summary: null,
      error: null,
    });
    if (wasAnalyzed) get().startAnalysis();
  },

  startAnalysis: (depthOverride, fromPly = 0) => {
    const { fens, depth, engineKind } = get();
    const eng = ENGINES[engineKind];
    const engName = engineKind === 'pawn' ? 'Pawn' : 'Stockfish';
    const useDepth = depthOverride ?? depth;
    let startFrom = fromPly;
    if (depthOverride !== undefined && depthOverride !== depth) {
      set({ depth: depthOverride });
    }
    if (depthOverride !== undefined) {
      // Явный перезапуск — сбрасываем все оценки, комментарии и итоги,
      // чтобы UI не показывал устаревшие данные, пока идёт новый расчёт.
      runToken++;
      set({
        analyses: new Array(fens.length).fill(undefined),
        moveMeta: new Array(get().sans.length).fill(undefined),
        summary: null,
      });
      startFrom = 0;
    }
    const currentAnalyses = get().analyses;
    // Находим первую неанализированную позицию (не раньше startFrom).
    let firstUnanalyzed = -1;
    for (let i = startFrom; i < fens.length; i++) {
      if (!currentAnalyses[i]) {
        firstUnanalyzed = i;
        break;
      }
    }
    if (firstUnanalyzed === -1) {
      finishSummary(set, get);
      return;
    }
    const token = ++runToken;
    const total = fens.length - firstUnanalyzed;
    set({
      analyzing: true,
      engineStatus: 'analyzing',
      progressDone: 0,
      progressTotal: total,
      error: null,
    });

    const analyzeSequentially = async (): Promise<void> => {
      // Асинхронная инициализация движка.
      set({ engineStatus: 'loading' });
      try {
        await eng.ensureReady();
      } catch {
        if (token === runToken) {
          set({ analyzing: false, engineStatus: 'off', error: `Не удалось загрузить движок ${engName}` });
        }
        return;
      }
      if (token !== runToken) return;

      for (let i = firstUnanalyzed; i < fens.length; i++) {
        if (token !== runToken) return;
        let result: PlyEval;
        const synth = syntheticEval(fens[i]);
        if (synth) {
          result = synth;
        } else {
          try {
            const r = await eng.evalPosition(fens[i], useDepth);
            if (token !== runToken) return;
            result = {
              cp: r.cp,
              mate: r.mate,
              bestUci: r.bestUci,
              pvUci: r.pvUci,
              pvSan: uciToSan(fens[i], r.pvUci),
              depth: r.depth,
              nodes: r.nodes,
              timeMs: r.timeMs,
            };
          } catch {
            if (token !== runToken) return;
            result = { cp: null, mate: null, bestUci: null, pvUci: [], pvSan: [], depth: 0, nodes: 0, timeMs: 0 };
          }
        }
        if (token !== runToken) return;
        set((state) => {
          const next = state.analyses.slice();
          next[i] = result;
          const nextMeta = state.moveMeta.slice();
          // Как только есть обе оценки, строим комментарий для хода, ведущего в эту позицию.
          if (i >= 1 && next[i - 1]) {
            const meta = buildMoveMeta({ fens: state.fens, sans: state.sans, analyses: next, ply: i, opening: state.opening ? { name: state.opening, prefixLen: state.openingPrefixLen } : null });
            if (meta) nextMeta[i - 1] = meta;
          }
          return { analyses: next, moveMeta: nextMeta, progressDone: i - firstUnanalyzed + 1 };
        });
        await new Promise((r) => setTimeout(r, 0)); // даём UI обновиться
      }
      if (token !== runToken) return;
      finishSummary(set, get);
      set({ analyzing: false, engineStatus: 'ready' });
    };

    void analyzeSequentially();
  },

  stopAnalysis: () => {
    runToken++;
    ENGINES[get().engineKind].stop();
    set({ analyzing: false, engineStatus: 'ready', progressTotal: 0 });
    finishSummary(set, get);
  },

  deepenCurrent: () => {
    const { fens, currentPly, analyzing, depth, engineKind } = get();
    if (analyzing) return;
    const eng = ENGINES[engineKind];
    const engName = engineKind === 'pawn' ? 'Pawn' : 'Stockfish';
    const token = ++runToken;
    const targetPly = currentPly;
    const deepenDepth = Math.min(depth + 4, 22);
    set({ analyzing: true, engineStatus: 'analyzing', progressTotal: 1, progressDone: 0 });
    (async () => {
      set({ engineStatus: 'loading' });
      try {
        await eng.ensureReady();
      } catch {
        if (token === runToken) {
          set({ analyzing: false, engineStatus: 'off', error: `Не удалось загрузить движок ${engName}` });
        }
        return;
      }
      if (token !== runToken) return;
      const synth = syntheticEval(fens[targetPly]);
      let result: PlyEval;
      if (synth) {
        result = synth;
      } else {
        try {
          const r = await eng.evalPosition(fens[targetPly], deepenDepth);
          if (token !== runToken) return;
          result = {
            cp: r.cp,
            mate: r.mate,
            bestUci: r.bestUci,
            pvUci: r.pvUci,
            pvSan: uciToSan(fens[targetPly], r.pvUci),
            depth: r.depth,
            nodes: r.nodes,
            timeMs: r.timeMs,
          };
        } catch {
          if (token === runToken) {
            set({ analyzing: false, engineStatus: 'ready', error: 'Движок не ответил на запрос' });
          }
          return;
        }
      }
      if (token !== runToken) return;
      set((state) => {
        const next = state.analyses.slice();
        next[targetPly] = result;
        const nextMeta = state.moveMeta.slice();
        if (targetPly >= 1 && next[targetPly - 1]) {
          const meta = buildMoveMeta({ fens: state.fens, sans: state.sans, analyses: next, ply: targetPly, opening: state.opening ? { name: state.opening, prefixLen: state.openingPrefixLen } : null });
          if (meta) nextMeta[targetPly - 1] = meta;
        }
        if (targetPly + 1 < next.length && next[targetPly + 1]) {
          const meta = buildMoveMeta({ fens: state.fens, sans: state.sans, analyses: next, ply: targetPly + 1, opening: state.opening ? { name: state.opening, prefixLen: state.openingPrefixLen } : null });
          if (meta) nextMeta[targetPly] = meta;
        }
        return { analyses: next, moveMeta: nextMeta };
      });
      finishSummary(set, get);
      set({ analyzing: false, engineStatus: 'ready', progressTotal: 0 });
    })();
  },

  clearError: () => set({ error: null }),
}));

// ---------- Вспомогательные функции ----------

type Setter = (partial: Partial<AnalysisStore> | ((s: AnalysisStore) => Partial<AnalysisStore>)) => void;
type Getter = () => AnalysisStore;

function finishSummary(set: Setter, get: Getter): void {
  const { fens, sans, analyses, moveMeta, headers, opening, openingPrefixLen } = get();
  const analyzedCount = analyses.filter(Boolean).length;
  if (analyzedCount === 0) return;
  const summary = computeSummary({
    fens,
    sans,
    moveMeta,
    analyses,
    headers,
    opening: opening ? { name: opening, prefixLen: openingPrefixLen } : null,
  });
  set({ summary });
}

/**
 * Разбирает PGN и заполняет состояние партии без автозапуска анализа
 * (используется при загрузке сохранённой партии).
 */
function loadFromPgnSilent(
  get: Getter,
  set: Setter,
  pgn: string,
): boolean {
  let chess: Chess;
  try {
    chess = new Chess();
    chess.loadPgn(pgn.trim());
  } catch (e) {
    set({ error: e instanceof Error ? e.message.replace(/^Invalid /, 'Ошибка PGN: ') : 'Не удалось разобрать PGN' });
    return false;
  }
  const history = chess.history({ verbose: true });
  if (history.length === 0) {
    set({ error: 'В PGN нет ходов' });
    return false;
  }
  const startFen = history[0].before;
  const fens = [startFen, ...history.map((h) => h.after)];
  const sans = history.map((h) => h.san);
  const fromTos = history.map((h) => ({ from: h.from, to: h.to }));
  const openingMeta = computeOpeningMeta(sans);
  const headers = chess.getHeaders();
  runToken++;
  set({
    fens,
    sans,
    fromTos,
    headers,
    ...openingMeta,
    analyses: new Array(fens.length),
    moveMeta: new Array(sans.length),
    summary: null,
    analyzed: false,
    sourcePgn: pgn.trim(),
    currentPly: 0,
    analyzing: false,
    progressDone: 0,
    progressTotal: 0,
    error: null,
  });
  return true;
}

/** Формат сохраняемого анализа. Массивы той же длины, что fens/sans; пропуски — null. */
export interface SerializedAnalysis {
  analyses: (PlyEval | null)[];
  moveMeta: (MoveMeta | null)[];
  summary: GameSummary | null;
  opening: string | null;
}

/**
 * Сериализует текущий результат анализа в JSON-строку для БД.
 * Возвращает null, если анализировать ещё нечего.
 */
export function serializeAnalysis(state: AnalysisStore): string | null {
  if (state.analyses.length === 0 || state.analyses.every((a) => !a)) return null;
  const data: SerializedAnalysis = {
    analyses: state.analyses.map((a) => a ?? null),
    moveMeta: state.moveMeta.map((m) => m ?? null),
    summary: state.summary,
    opening: state.opening,
  };
  return JSON.stringify(data);
}

