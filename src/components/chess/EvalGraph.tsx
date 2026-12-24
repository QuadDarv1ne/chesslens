'use client';

// График оценки партии (кликабельный): чем выше — тем лучше для белых.
import { useMemo, useRef, useState } from 'react';
import { useAnalysisStore } from '@/lib/store';
import { evalToWin, formatEval } from '@/lib/chess/analysis';
import { parseFenMeta } from '@/lib/chess/utils';
import { useClassificationMeta } from '@/lib/theme';

const W = 600;
const H = 130;
const MID = H / 2;

/** Классификации, которые отмечаем точками на графике (значимые события партии). */
const MARKED = new Set(['brilliant', 'mistake', 'blunder', 'miss']);

export function EvalGraph() {
  const analyses = useAnalysisStore((s) => s.analyses);
  const fens = useAnalysisStore((s) => s.fens);
  const sans = useAnalysisStore((s) => s.sans);
  const moveMeta = useAnalysisStore((s) => s.moveMeta);
  const currentPly = useAnalysisStore((s) => s.currentPly);
  const goTo = useAnalysisStore((s) => s.goTo);
  const metaMap = useClassificationMeta();
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverPly, setHoverPly] = useState<number | null>(null);

  const points = useMemo(() => {
    const n = analyses.length;
    if (n < 2) return [];
    const arr: { x: number; y: number; win: number; ply: number; defined: boolean }[] = [];
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * W;
      const e = analyses[i];
      const win = e ? evalToWin(e, 'w') : 50;
      arr.push({ x, y: H - (win / 100) * H, win, ply: i, defined: !!e });
    }
    return arr;
  }, [analyses]);

  const segments = useMemo(() => {
    const segs: { d: string; fill: string }[] = [];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      // Не соединяем разрыв: если позиция не оценена, кривая прерывается.
      if (!a.defined || !b.defined) continue;
      const avg = (a.win + b.win) / 2;
      const yMid = H - MID;
      // Область между кривой и средней линией: выше середины — территория белых.
      // Цвета берутся из темы оформления (var(--graph-white/black)).
      const fill = avg >= 50 ? 'var(--graph-white)' : 'var(--graph-black)';
      const d =
        `M ${a.x} ${yMid} L ${a.x} ${a.y} L ${b.x} ${b.y} L ${b.x} ${yMid} Z`;
      segs.push({ d, fill });
    }
    return segs;
  }, [points]);

  const linePath = useMemo(() => {
    const parts: string[] = [];
    let d = '';
    for (const p of points) {
      if (!p.defined) {
        if (d) {
          parts.push(d);
          d = '';
        }
        continue;
      }
      d += (d ? ' L ' : 'M ') + `${p.x} ${p.y}`;
    }
    if (d) parts.push(d);
    return parts.join(' ');
  }, [points]);

  // Точки значимых событий (зевок, ошибка, упущенный мат, бриллиант) поверх кривой.
  const markers = useMemo(() => {
    const out: { ply: number; x: number; y: number; color: string; label: string }[] = [];
    for (let p = 1; p <= sans.length; p++) {
      const meta = moveMeta[p - 1];
      if (!meta || !MARKED.has(meta.classification)) continue;
      const pt = points[p];
      if (!pt || !pt.defined) continue;
      const m = metaMap[meta.classification];
      out.push({ ply: p, x: pt.x, y: pt.y, color: m.color, label: `${m.label}: ${sans[p - 1]}` });
    }
    return out;
  }, [points, sans, moveMeta, metaMap]);

  const plyFromEvent = (clientX: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const n = analyses.length;
    if (n < 2) return null;
    return Math.round(ratio * (n - 1));
  };

  const handlePointer = (e: React.PointerEvent, click: boolean) => {
    const ply = plyFromEvent(e.clientX);
    if (ply === null) return;
    setHoverPly(ply);
    if (click) goTo(ply);
  };

  const markerPly = hoverPly ?? currentPly;
  const markerPoint = points[markerPly];
  const markerEval = analyses[markerPly];
  const hasData = points.some((p) => p.defined);

  const fenMeta = useMemo(() => parseFenMeta(fens), [fens]);

  return (
    <div className="rounded-xl border border-border bg-panel p-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground/90">График оценки</h3>
        {hasData && markerEval ? (
          <span className="text-xs text-muted-foreground">
            {markerPly > 0 && sans[markerPly - 1] ? (
              <span className="font-mono">
              {fenMeta.moveNo(markerPly)}
              {fenMeta.isWhitePly(markerPly) ? '.' : '...'} {sans[markerPly - 1]} ·{' '}
              </span>
            ) : null}
            <span className="font-semibold text-foreground">{formatEval(markerEval)}</span>
          </span>
        ) : null}
      </div>
      <div
        className="relative cursor-crosshair select-none"
        onPointerDown={(e) => handlePointer(e, true)}
        onPointerMove={(e) => handlePointer(e, false)}
        onPointerLeave={() => setHoverPly(null)}
        role="slider"
        aria-label="Навигация по графику оценки"
        aria-valuenow={currentPly}
        aria-valuemin={0}
        aria-valuemax={Math.max(0, fens.length - 1)}
        aria-valuetext={
          markerPly > 0 && sans[markerPly - 1]
            ? `Позиция ${markerPly}, ход ${sans[markerPly - 1]}, оценка ${markerEval ? formatEval(markerEval) : 'нет'}`
            : 'Начальная позиция'
        }
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          // Shift+стрелка — переход к ошибкам, его обрабатывает глобальный обработчик.
          if (e.shiftKey) return;
          // Останавливаем всплытие: иначе глобальный обработчик в page.tsx
          // сработает следом и сдвинет позицию ещё на один ход.
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'ArrowLeft') goTo(Math.max(0, currentPly - 1));
          else goTo(Math.min(fens.length - 1, currentPly + 1));
        }}
      >
        {hasData ? (
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="block h-[130px] w-full rounded-md bg-panel-soft"
          >
            {/* середина */}
            <line x1={0} y1={MID} x2={W} y2={MID} style={{ stroke: 'var(--graph-mid)' }} strokeWidth={1} strokeDasharray="4 4" />
            {/* области перевеса */}
            {segments.map((s, i) => (
              <path key={i} d={s.d} style={{ fill: s.fill }} opacity={0.9} />
            ))}
            {/* кривая */}
            <path d={linePath} fill="none" stroke="#10b981" strokeWidth={2} />
            {/* значимые события: зевок, ошибка, упущенный мат, бриллиант */}
            {markers.map((m) => (
              <g key={m.ply}>
                <circle
                  cx={m.x}
                  cy={m.y}
                  r={3.5}
                  fill={m.color}
                  style={{ stroke: 'var(--panel-soft)' }}
                  strokeWidth={1.5}
                />
                <title>{m.label}</title>
              </g>
            ))}
            {/* текущая позиция */}
            {markerPoint ? (
              <>
                <line x1={markerPoint.x} y1={0} x2={markerPoint.x} y2={H} stroke="#10b981" strokeWidth={1} opacity={0.6} />
                <circle cx={markerPoint.x} cy={markerPoint.y} r={4} fill="#10b981" style={{ stroke: 'var(--panel-soft)' }} strokeWidth={1.5} />
              </>
            ) : null}
          </svg>
        ) : (
          <div className="flex h-[130px] items-center justify-center rounded-md bg-panel-soft text-sm text-muted-foreground/70">
            График появится после анализа партии
          </div>
        )}
      </div>
      <div className="mt-1.5 flex justify-between text-[10px] text-muted-foreground/70">
        <span>▲ перевес белых</span>
        <span>точки — ошибки, зевки и бриллианты</span>
        <span>▼ перевес чёрных</span>
      </div>
    </div>
  );
}
