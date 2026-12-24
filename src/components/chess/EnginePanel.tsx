'use client';

// Панель движка: статус, оценка, линия, управление анализом.
import { Play, Square, Search, Loader2, Brain, Cpu } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAnalysisStore } from '@/lib/store';
import { formatEval } from '@/lib/chess/analysis';
import { toast } from 'sonner';

const DEPTHS = [10, 12, 14, 16, 18];

const STATUS_LABEL: Record<string, { text: string; color: string }> = {
  off: { text: 'Выключен', color: 'bg-muted-foreground' },
  loading: { text: 'Загрузка движка…', color: 'bg-amber-400 animate-pulse' },
  ready: { text: 'Готов', color: 'bg-emerald-500' },
  analyzing: { text: 'Анализирует…', color: 'bg-emerald-400 animate-pulse' },
};

export function EnginePanel() {
  const engineStatus = useAnalysisStore((s) => s.engineStatus);
  const engineKind = useAnalysisStore((s) => s.engineKind);
  const setEngineKind = useAnalysisStore((s) => s.setEngineKind);
  const depth = useAnalysisStore((s) => s.depth);
  const analyzing = useAnalysisStore((s) => s.analyzing);
  const progressDone = useAnalysisStore((s) => s.progressDone);
  const progressTotal = useAnalysisStore((s) => s.progressTotal);
  const analyses = useAnalysisStore((s) => s.analyses);
  const currentPly = useAnalysisStore((s) => s.currentPly);
  const setDepth = useAnalysisStore((s) => s.setDepth);
  const startAnalysis = useAnalysisStore((s) => s.startAnalysis);
  const stopAnalysis = useAnalysisStore((s) => s.stopAnalysis);
  const deepenCurrent = useAnalysisStore((s) => s.deepenCurrent);

  const isPawn = engineKind === 'pawn';
  const statusText = isPawn ? (STATUS_LABEL[engineStatus]?.text ?? 'Выключен') : engineStatus === 'ready' ? 'Stockfish 19 готов' : STATUS_LABEL[engineStatus]?.text ?? 'Выключен';
  const status = { text: statusText, color: STATUS_LABEL[engineStatus]?.color ?? 'bg-muted-foreground' };
  const currentEval = analyses[currentPly];

  const nps =
    currentEval && currentEval.timeMs > 0
      ? Math.round((currentEval.nodes / currentEval.timeMs) * 1000)
      : null;

  return (
    <div className="rounded-xl border border-border bg-panel p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground/90">Движок</h3>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className={`h-2 w-2 rounded-full ${status.color}`} />
          {status.text}
          {analyzing && progressTotal > 1 ? ` ${progressDone}/${progressTotal}` : ''}
        </span>
      </div>

      {/* Выбор движка */}
      <div className="mb-3">
        <Select
          value={engineKind}
          onValueChange={(v) => {
            const kind = v === 'pawn' ? 'pawn' : 'stockfish';
            if (kind === engineKind) return;
            setEngineKind(kind);
            toast.success(kind === 'pawn' ? 'Движок переключён на Pawn (нейросеть)' : 'Движок переключён на Stockfish 19');
          }}
        >
          <SelectTrigger className="h-9 w-full border-border bg-panel-input text-foreground/90" aria-label="Движок анализа">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="border-border bg-panel-input text-foreground/90">
            <SelectItem value="stockfish">
              <span className="flex items-center gap-2">
                <Cpu className="h-3.5 w-3.5" /> Stockfish 19 (поиск, WASM)
              </span>
            </SelectItem>
            <SelectItem value="pawn">
              <span className="flex items-center gap-2">
                <Brain className="h-3.5 w-3.5" /> Pawn (нейросеть, 1 проход)
              </span>
            </SelectItem>
          </SelectContent>
        </Select>
        {isPawn ? (
          <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground/80">
            Pawn — трансформер на 0.94M параметров: один проход без поиска, ~2000 Elo. Видит только текущую позицию,
            оценка — вероятность победы. Глубина не применяется.
          </p>
        ) : null}
      </div>

      {/* Оценка текущей позиции */}
      <div className="mb-3 flex items-baseline gap-3">
        <span className="font-mono text-2xl font-bold text-foreground">{formatEval(currentEval)}</span>
        {currentEval ? (
          <span className="text-xs text-muted-foreground">
            {currentEval.depth > 1 ? `глубина ${currentEval.depth}` : 'оценка нейросети'}
            {currentEval.depth > 1 && currentEval.nodes > 0 ? ` · ${currentEval.nodes.toLocaleString('ru-RU')} узлов` : ''}
            {currentEval.depth > 1 && nps ? ` · ${(nps / 1000).toFixed(0)} тыс. узлов/с` : ''}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">позиция ещё не оценена</span>
        )}
      </div>

      {/* Линия */}
      {currentEval?.pvSan?.length ? (
        <div className="mb-3 rounded-lg bg-panel-soft px-3 py-2">
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground/70">Лучшая линия</span>
          <p className="mt-0.5 font-mono text-xs leading-relaxed text-emerald-700 night:text-emerald-300">
            {currentEval.pvSan.join(' ')}
          </p>
        </div>
      ) : null}

      {/* Управление */}
      <div className="flex flex-wrap items-center gap-2">
        {!isPawn ? (
          <Select
            value={String(depth)}
            onValueChange={(v) => {
              const next = parseInt(v, 10);
              if (next === depth) return;
              setDepth(next);
              const recounting = useAnalysisStore.getState().analyzing;
              toast.success(`Глубина анализа: ${next}${recounting ? ' — пересчитываю партию' : ''}`);
            }}
          >
            <SelectTrigger className="h-9 w-[130px] border-border bg-panel-input text-foreground/90" aria-label="Глубина анализа">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="border-border bg-panel-input text-foreground/90">
              {DEPTHS.map((d) => (
                <SelectItem key={d} value={String(d)}>
                  Глубина {d}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}

        {analyzing ? (
          <Button
            variant="outline"
            className="h-9 border-border bg-panel-input text-foreground/90 hover:bg-accent"
            onClick={stopAnalysis}
          >
            <Square className="mr-1.5 h-3.5 w-3.5" /> Стоп
          </Button>
        ) : (
          <Button
            className="h-9 bg-emerald-600 text-white hover:bg-emerald-500"
            onClick={() => startAnalysis(depth)}
          >
            <Play className="mr-1.5 h-3.5 w-3.5" /> Анализировать партию
          </Button>
        )}

        {!isPawn ? (
          <Button
            variant="outline"
            className="h-9 border-border bg-panel-input text-foreground/90 hover:bg-accent"
            disabled={analyzing}
            onClick={deepenCurrent}
            title="Углублённый поиск (глубина 18) для текущей позиции"
          >
            <Search className="mr-1.5 h-3.5 w-3.5" /> Углубить позицию
          </Button>
        ) : null}
      </div>

      {analyzing && progressTotal > 0 ? (
        <div className="mt-3">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-panel-soft">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-200"
              style={{ width: `${Math.round((progressDone / progressTotal) * 100)}%` }}
            />
          </div>
        </div>
      ) : null}

      {!analyzing && engineStatus === 'off' ? (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground/70">
          <Loader2 className="h-3 w-3 animate-spin" />
          {isPawn ? 'Модель Pawn загрузится при первом анализе (~2 МБ).' : 'Движок загрузится при первом анализе (~1.7 МБ WASM).'}
        </p>
      ) : null}
    </div>
  );
}
