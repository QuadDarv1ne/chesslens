'use client';

// ChessLens — анализ шахматных партий в браузере (Stockfish 19 WASM).
import { useEffect, useRef, useState } from 'react';
import { Crown, Upload, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/theme-toggle';
import { UserMenu, useUserState } from '@/components/auth/user-menu';
import { AnalysisBoard } from '@/components/chess/AnalysisBoard';
import { MoveList } from '@/components/chess/MoveList';
import { EvalGraph } from '@/components/chess/EvalGraph';
import { EnginePanel } from '@/components/chess/EnginePanel';
import { SummaryPanel } from '@/components/chess/SummaryPanel';
import { CommentCard } from '@/components/chess/CommentCard';
import { ImportDialog } from '@/components/chess/ImportDialog';
import { useAnalysisStore, serializeAnalysis } from '@/lib/store';
import { saveGame } from '@/lib/games-client';
import { SAMPLE_GAMES } from '@/lib/chess/samples';
import { toast } from 'sonner';

/** Метаданные для сохранения: имена игроков и результат из PGN-заголовков. */
function buildGameMeta(store: {
  headers: Record<string, string>;
}): { white: string; black: string; result: string } {
  const h = store.headers ?? {};
  const fallback = (key: string, def: string) => (h[key] && h[key] !== '?' ? h[key] : def);
  return {
    white: fallback('White', 'Белые'),
    black: fallback('Black', 'Чёрные'),
    result: fallback('Result', '*'),
  };
}

export default function Home() {
  const [importOpen, setImportOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const loadFromPgn = useAnalysisStore((s) => s.loadFromPgn);
  const error = useAnalysisStore((s) => s.error);
  const clearError = useAnalysisStore((s) => s.clearError);
  const engineKind = useAnalysisStore((s) => s.engineKind);
  const isPawn = engineKind === 'pawn';
  const sampleLoaded = useRef(false);
  const { user } = useUserState();

  // Автозагрузка примера партии при первом открытии страницы.
  // Только если партия ещё не загружена: иначе возврат с другой страницы
  // затирал бы партию пользователя.
  useEffect(() => {
    if (sampleLoaded.current) return;
    sampleLoaded.current = true;
    const { sans, fens } = useAnalysisStore.getState();
    if (sans.length === 0 && fens.length <= 1) {
      loadFromPgn(SAMPLE_GAMES[0].pgn);
    }
  }, [loadFromPgn]);

  // Открытие сохранённой партии из кабинета: /?game=<id>.
  useEffect(() => {
    const gameId = new URLSearchParams(window.location.search).get('game');
    if (!gameId) return;
    let cancelled = false;
    (async () => {
      const { getGame } = await import('@/lib/games-client');
      const game = await getGame(gameId);
      if (cancelled) return;
      if (game) {
        useAnalysisStore.getState().loadSavedGame({ pgn: game.pgn, analysis: game.analysis });
        toast.success('Партия загружена из личного кабинета');
      } else {
        toast.error('Не удалось загрузить сохранённую партию');
      }
      // Убираем параметр из URL, чтобы F5 не перезагружал партию поверх ручных ходов.
      window.history.replaceState(null, '', '/');
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Ошибки хранилища -> тосты.
  useEffect(() => {
    if (error) {
      toast.error(error);
      clearError();
    }
  }, [error, clearError]);

  // Клавиатурная навигация по партии.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      const tag = (el?.tagName ?? '').toLowerCase();
      // Не перехватываем ввод в полях и редактируемых областях.
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || el?.isContentEditable) return;
      // Если фокус на элементе со своей обработкой клавиш (например, график оценки),
      // он сам обработает стрелки и остановит всплытие.
      if (e.defaultPrevented) return;
      const store = useAnalysisStore.getState();
      if (e.key === 'ArrowLeft' && e.shiftKey) {
        e.preventDefault();
        store.jumpToMistake(-1);
      } else if (e.key === 'ArrowRight' && e.shiftKey) {
        e.preventDefault();
        store.jumpToMistake(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        store.step(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        store.step(1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        store.goToStart();
      } else if (e.key === 'End') {
        e.preventDefault();
        store.goToEnd();
      } else if (e.key === 'f' || e.key === 'F' || e.key === 'а' || e.key === 'А') {
        store.flip();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Сохранение текущей партии с анализом в личный кабинет.
  const handleSave = async () => {
    const store = useAnalysisStore.getState();
    if (store.sans.length === 0) {
      toast.error('Нет партии для сохранения — загрузите PGN или сыграйте ходы');
      return;
    }
    if (!store.sourcePgn) {
      toast.error('Сохранить можно партию, загруженную из PGN (после ручных ходов PGN устарел)');
      return;
    }
    setSaving(true);
    try {
      const analysis = serializeAnalysis(store);
      const meta = buildGameMeta(store);
      const id = await saveGame({
        pgn: store.sourcePgn,
        white: meta.white,
        black: meta.black,
        result: meta.result,
        opening: store.opening,
        analysis,
        analyzed: !!analysis,
      });
      if (id) {
        toast.success('Партия сохранена в личном кабинете');
      } else {
        toast.error('Не удалось сохранить партию. Войдите в аккаунт и попробуйте ещё раз.');
      }
    } catch {
      toast.error('Не удалось сохранить партию');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      {/* Шапка */}
      <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 px-3 py-2.5 sm:px-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600/15 text-emerald-700 night:text-emerald-400">
              <Crown className="h-4.5 w-4.5" />
            </span>
            <div>
              <span className="block text-sm font-bold leading-tight text-foreground">ChessLens</span>
              <span className="hidden text-[11px] leading-tight text-muted-foreground sm:block">анализ шахматных партий</span>
            </div>
            <span className="ml-2 hidden rounded-full border border-emerald-600/30 bg-emerald-600/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 night:text-emerald-400 sm:inline">
              {isPawn ? 'Pawn · нейросеть · в браузере' : 'Stockfish 19 · WASM · в браузере'}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <ThemeToggle />
            <UserMenu />
            {user && (
              <Button
                variant="outline"
                className="h-9 gap-1.5"
                onClick={handleSave}
                disabled={saving}
                title="Сохранить партию с анализом в личный кабинет"
              >
                <Save className={`h-4 w-4 ${saving ? 'animate-pulse' : ''}`} />
                <span className="hidden sm:inline">Сохранить</span>
              </Button>
            )}
            <Button className="h-9 bg-emerald-600 text-white hover:bg-emerald-500" onClick={() => setImportOpen(true)}>
              <Upload className="mr-1.5 h-4 w-4" />
              Загрузить партию
            </Button>
          </div>
        </div>
      </header>

      {/* Основной контент */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-3 py-4 sm:px-4">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(340px,400px)]">
          {/* Левая колонка: доска, разбор, график */}
          <div className="flex min-w-0 flex-col gap-4">
            <AnalysisBoard />
            <CommentCard />
            <EvalGraph />
          </div>

          {/* Правая колонка: итоги, движок, ходы */}
          <div className="flex min-w-0 flex-col gap-4">
            <SummaryPanel />
            <EnginePanel />
            <MoveList />
          </div>
        </div>

        {/* Подсказки */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-border bg-panel p-3.5">
            <p className="text-xs font-semibold text-foreground/90">Значки ходов</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              !! — бриллиант (жертва с перевесом), ★ — лучший ход, ! — отличный, ?! — неточность, ? — ошибка, ?? — зевок, M — упущенный мат.
            </p>
          </div>
          <div className="rounded-xl border border-border bg-panel p-3.5">
            <p className="text-xs font-semibold text-foreground/90">Клавиатура</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              ← → — по ходам, Shift+←/→ — по ошибкам (зевки, ошибки, упущенные маты, бриллианты), Home/End — начало/конец партии, F — перевернуть доску. Можно тянуть фигуры и продолжить партию с любой позиции.
            </p>
          </div>
          <div className="rounded-xl border border-border bg-panel p-3.5">
            <p className="text-xs font-semibold text-foreground/90">Точность и острота</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Точность считается по модели перевеса (как на lichess), острота — по близости оценок к равной борьбе и размаху колебаний.
            </p>
          </div>
        </div>
      </main>

      {/* Подвал */}
      <footer className="mt-auto border-t border-border">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-3 py-3 text-xs text-muted-foreground/80 sm:px-4">
          <span>ChessLens — разбор партий словами, а не только стрелками. Вдохновлено сервисами анализа ArslanovChess, lichess и chess.com.</span>
          <span>
            {isPawn
              ? 'Движок Pawn (нейросеть) работает локально в вашем браузере.'
              : 'Движок Stockfish 19 работает локально в вашем браузере через WebAssembly.'}
          </span>
        </div>
      </footer>

      <ImportDialog open={importOpen} onOpenChange={setImportOpen} />
    </div>
  );
}
