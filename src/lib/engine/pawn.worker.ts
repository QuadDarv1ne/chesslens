// Web Worker инференса Pawn (нейросеть 0.94M параметров, encoder-only трансформер).
//
// Порт модели из https://github.com/d3xvn/pawn (MIT): тот же forward pass,
// что в pawn/model.py + pawn/board.py, только на Float32-массивах без зависимостей.
//
// Файл самодостаточный (без импортов/экспортов): компилируется tsc в
// public/models/pawn/pawn.worker.js (scripts/build-pawn-worker.js) и грузится
// обычным <Worker> как statический ассет — Turbopack не бандлит TS-воркеры.
//
// Архитектура: 64 токена клеток -> 8 блоков (RMSNorm + QK-norm attention +
// Geometric Attention Bias + SwiGLU MLP) -> policy-голова (bilinear from/to,
// 4096 логитов) и value-голова (вероятность победы стороны, ходящей в позиции).

interface PawnConfig {
  dim: number;
  layers: number;
  heads: number;
  mlp_mult: number;
  gab: boolean;
  gab_pool: number;
  gab_hidden: number;
  gab_templates: number;
  policy_dim: number;
  value_dim: number;
}

const DEFAULT_PAWN_CONFIG: PawnConfig = {
  dim: 96,
  layers: 8,
  heads: 4,
  mlp_mult: 2.0,
  gab: true,
  gab_pool: 4,
  gab_hidden: 32,
  gab_templates: 16,
  policy_dim: 32,
  value_dim: 8,
};

/** Тензор весов: плоские Float32-данные + форма. */
interface Tensor {
  data: Float32Array;
  shape: number[];
}

type TensorMap = Map<string, Tensor>;

/** Разбор safetensors (BF16 -> Float32, F32 как есть). */
function parseSafetensors(buffer: ArrayBuffer): TensorMap {
  const view = new DataView(buffer);
  const headerLen = Number(view.getBigUint64(0, true));
  const headerBytes = new Uint8Array(buffer, 8, headerLen);
  const header = JSON.parse(new TextDecoder().decode(headerBytes)) as Record<
    string,
    { dtype: string; shape: number[]; data_offsets: [number, number] }
  >;
  const dataStart = 8 + headerLen;
  const tensors: TensorMap = new Map();
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  for (const [name, meta] of Object.entries(header)) {
    if (name === '__metadata__') continue;
    const [start, end] = meta.data_offsets;
    const count = (end - start) / (meta.dtype === 'BF16' ? 2 : 4);
    const slice = buffer.slice(dataStart + start, dataStart + end);
    const data = new Float32Array(count);
    if (meta.dtype === 'BF16') {
      const u16 = new Uint16Array(slice);
      for (let i = 0; i < count; i++) {
        u32[0] = u16[i] << 16;
        data[i] = f32[0];
      }
    } else if (meta.dtype === 'F32') {
      data.set(new Float32Array(slice));
    } else {
      throw new Error(`Неизвестный тип тензора ${name}: ${meta.dtype}`);
    }
    tensors.set(name, { data, shape: meta.shape });
  }
  return tensors;
}

// ---------- Кодирование позиции ----------

const OWN: Record<string, number> = { P: 1, N: 2, B: 3, R: 4, Q: 5, K: 6 };
const OPP: Record<string, number> = { P: 7, N: 8, B: 9, R: 10, Q: 11, K: 12 };

interface PawnBoardInput {
  /** Типы фигур на 64 клетках: 0 — пусто, 1..6 — свои, 7..12 — чужие. */
  pieces: Uint8Array;
  /** Права рокировки: 4 бита (свой король, своя ферзь, чужой король, чужой ферзь). */
  castle: number;
  /** Поле взятия на проходе: файл a=1..h=8, 0 — нет. */
  ep: number;
  /** Чёрные ходят — доска зеркалится (модель всегда играет "вверх"). */
  flip: boolean;
}

/**
 * Кодирует FEN в формат модели. Всё видется со стороны ходящего: если ходят
 * чёрные, ранги зеркалятся (sq ^ 56), а цвета фигур меняются местами.
 */
function encodeFen(fen: string): PawnBoardInput {
  const parts = fen.trim().split(/\s+/);
  const placement = parts[0] ?? '8/8/8/8/8/8/8/8';
  const stm = parts[1] ?? 'w';
  const castling = parts[2] ?? '-';
  const ep = parts[3] ?? '-';
  const flip = stm === 'b';
  const pieces = new Uint8Array(64);
  let rank = 7;
  let file = 0;
  for (const ch of placement) {
    if (ch === '/') {
      rank -= 1;
      file = 0;
    } else if (ch >= '1' && ch <= '8') {
      file += ch.charCodeAt(0) - 48;
    } else {
      const white = ch === ch.toUpperCase();
      const p = ch.toUpperCase();
      const mine = white !== flip;
      let sq = rank * 8 + file;
      if (flip) sq ^= 56;
      pieces[sq] = mine ? (OWN[p] ?? 0) : (OPP[p] ?? 0);
      file += 1;
    }
  }
  let castle = 0;
  if (castling !== '-') {
    const ownKing = flip ? 'k' : 'K';
    const ownQueen = flip ? 'q' : 'Q';
    const oppKing = flip ? 'K' : 'k';
    const oppQueen = flip ? 'Q' : 'q';
    castle =
      (castling.includes(ownKing) ? 1 : 0) |
      (castling.includes(ownQueen) ? 2 : 0) |
      (castling.includes(oppKing) ? 4 : 0) |
      (castling.includes(oppQueen) ? 8 : 0);
  }
  const epIdx = ep === '-' || ep.length === 0 ? 0 : ep.charCodeAt(0) - 96;
  return { pieces, castle, ep: epIdx, flip };
}

/** Индекс хода (from*64+to) в зеркале, если ходят чёрные. */
function uciToIdx(uci: string, flip: boolean): number {
  let f = uci.charCodeAt(0) - 97 + 8 * (uci.charCodeAt(1) - 49);
  let t = uci.charCodeAt(2) - 97 + 8 * (uci.charCodeAt(3) - 49);
  if (flip) {
    f ^= 56;
    t ^= 56;
  }
  return f * 64 + t;
}

// ---------- Математика ----------

/** Точная GELU через erf (как nn.gelu в MLX). */
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-ax * ax);
  return sign * y;
}

function gelu(x: number): number {
  return 0.5 * x * (1 + erf(x * 0.7071067811865476));
}

function silu(x: number): number {
  return x / (1 + Math.exp(-x));
}

/** RMSNorm по последнему измерению матрицы rows×dim. */
function rmsNormRows(x: Float32Array, w: Float32Array, out: Float32Array, rows: number, dim: number): void {
  for (let r = 0; r < rows; r++) {
    const off = r * dim;
    let ss = 0;
    for (let i = 0; i < dim; i++) {
      const v = x[off + i];
      ss += v * v;
    }
    const inv = 1 / Math.sqrt(ss / dim + 1e-5);
    for (let i = 0; i < dim; i++) out[off + i] = x[off + i] * inv * w[i];
  }
}

/** LayerNorm по последнему измерению матрицы rows×dim. */
function layerNormRows(
  x: Float32Array,
  w: Float32Array,
  b: Float32Array | undefined,
  out: Float32Array,
  rows: number,
  dim: number,
): void {
  for (let r = 0; r < rows; r++) {
    const off = r * dim;
    let mean = 0;
    for (let i = 0; i < dim; i++) mean += x[off + i];
    mean /= dim;
    let varSum = 0;
    for (let i = 0; i < dim; i++) {
      const d = x[off + i] - mean;
      varSum += d * d;
    }
    const inv = 1 / Math.sqrt(varSum / dim + 1e-5);
    for (let i = 0; i < dim; i++) {
      const wi = w[i];
      out[off + i] = (x[off + i] - mean) * inv * wi + (b ? b[i] : 0);
    }
  }
}

/** Линейный слой y = x·Wᵀ + b для матрицы rows×in (W: out×in). */
function linearRows(
  w: Float32Array,
  b: Float32Array | undefined,
  outDim: number,
  inDim: number,
  rows: number,
  x: Float32Array,
  y: Float32Array,
): void {
  for (let r = 0; r < rows; r++) {
    const xr = r * inDim;
    const yr = r * outDim;
    for (let o = 0; o < outDim; o++) {
      let s = b ? b[o] : 0;
      const wo = o * inDim;
      for (let i = 0; i < inDim; i++) s += w[wo + i] * x[xr + i];
      y[yr + o] = s;
    }
  }
}

// ---------- Модель ----------

class PawnModel {
  readonly cfg: PawnConfig;
  private t: TensorMap;

  // Буферы-черновики (создаются один раз, переиспользуются на каждом forward).
  private x: Float32Array;
  private y: Float32Array;
  private xn: Float32Array;
  private qkv: Float32Array;
  private q: Float32Array;
  private k: Float32Array;
  private v: Float32Array;
  private scores: Float32Array;
  private attnOut: Float32Array;
  private proj: Float32Array;
  private up: Float32Array;
  private mlp: Float32Array;
  private gabZ: Float32Array;
  private gabH: Float32Array;
  private gabM: Float32Array;
  private gabT: Float32Array;
  private pq: Float32Array;
  private pk: Float32Array;
  private v1: Float32Array;
  private v2: Float32Array;
  private logits: Float32Array;

  constructor(cfg: PawnConfig, tensors: TensorMap) {
    this.cfg = cfg;
    this.t = tensors;
    const d = cfg.dim;
    const T = 64;
    this.x = new Float32Array(T * d);
    this.y = new Float32Array(T * d);
    this.xn = new Float32Array(T * d);
    this.qkv = new Float32Array(T * 3 * d);
    this.q = new Float32Array(cfg.heads * T * (d / cfg.heads));
    this.k = new Float32Array(cfg.heads * T * (d / cfg.heads));
    this.v = new Float32Array(cfg.heads * T * (d / cfg.heads));
    this.scores = new Float32Array(T * T);
    this.attnOut = new Float32Array(T * d);
    this.proj = new Float32Array(T * d);
    const hid = Math.round(cfg.mlp_mult * d);
    this.up = new Float32Array(T * 2 * hid);
    this.mlp = new Float32Array(T * hid);
    this.gabZ = new Float32Array(T * cfg.gab_pool);
    this.gabH = new Float32Array(cfg.gab_hidden);
    this.gabM = new Float32Array(cfg.heads * cfg.gab_templates);
    this.gabT = new Float32Array(cfg.heads * 64 * 64);
    this.pq = new Float32Array(T * cfg.policy_dim);
    this.pk = new Float32Array(T * cfg.policy_dim);
    this.v1 = new Float32Array(T * cfg.value_dim);
    this.v2 = new Float32Array(64);
    this.logits = new Float32Array(4096);
  }

  private tensor(name: string): Float32Array {
    const t = this.t.get(name);
    if (!t) throw new Error(`В модели нет тензора ${name}`);
    return t.data;
  }

  /** Forward pass одной позиции: 4096 логитов ходов + логит value-головы. */
  forward(input: PawnBoardInput): { logits: Float32Array; valueLogit: number } {
    const { pieces, castle, ep } = input;
    const cfg = this.cfg;
    const d = cfg.dim;
    const T = 64;
    const hid = Math.round(cfg.mlp_mult * d);
    const heads = cfg.heads;
    const dh = d / heads;

    // Эмбеддинги: тип фигуры + позиция клетки + права рокировки + взятие на проходе.
    const pieceW = this.tensor('piece.weight');
    const squareW = this.tensor('square');
    const castleW = this.tensor('castle.weight');
    const epW = this.tensor('ep.weight');
    for (let s = 0; s < T; s++) {
      const pOff = pieces[s] * d;
      const sOff = s * d;
      const cOff = castle * d;
      const eOff = ep * d;
      for (let i = 0; i < d; i++) {
        this.x[sOff + i] = pieceW[pOff + i] + squareW[sOff + i] + castleW[cOff + i] + epW[eOff + i];
      }
    }

    for (let layer = 0; layer < cfg.layers; layer++) {
      const p = `blocks.${layer}.`;
      // Attention: RMSNorm -> QKV -> QK-norm -> GAB-bias -> softmax -> proj.
      rmsNormRows(this.x, this.tensor(p + 'n1.weight'), this.y, T, d);
      linearRows(this.tensor(p + 'qkv.weight'), undefined, 3 * d, d, T, this.y, this.qkv);
      for (let h = 0; h < heads; h++) {
        const qBase = (h * T) * dh;
        for (let i = 0; i < T; i++) {
          const src = i * 3 * d + h * dh;
          for (let j = 0; j < dh; j++) {
            this.q[qBase + i * dh + j] = this.qkv[src + j];
            this.k[qBase + i * dh + j] = this.qkv[src + d + j];
            this.v[qBase + i * dh + j] = this.qkv[src + 2 * d + j];
          }
        }
      }
      rmsNormRows(this.q, this.tensor(p + 'qn.weight'), this.q, heads * T, dh);
      rmsNormRows(this.k, this.tensor(p + 'kn.weight'), this.k, heads * T, dh);

      if (cfg.gab) this.computeGab(layer);

      const scale = 1 / Math.sqrt(dh);
      for (let h = 0; h < heads; h++) {
        const qBase = h * T * dh;
        const biasBase = h * 4096;
        for (let i = 0; i < T; i++) {
          let max = -Infinity;
          for (let j = 0; j < T; j++) {
            const qOff = qBase + i * dh;
            const kOff = qBase + j * dh;
            let s = 0;
            for (let c = 0; c < dh; c++) s += this.q[qOff + c] * this.k[kOff + c];
            s = s * scale + (cfg.gab ? this.gabT[biasBase + i * 64 + j] : 0);
            this.scores[i * T + j] = s;
            if (s > max) max = s;
          }
          let sum = 0;
          for (let j = 0; j < T; j++) {
            const e = Math.exp(this.scores[i * T + j] - max);
            this.scores[i * T + j] = e;
            sum += e;
          }
          const inv = 1 / sum;
          for (let c = 0; c < dh; c++) this.attnOut[i * d + h * dh + c] = 0;
          for (let j = 0; j < T; j++) {
            const a = this.scores[i * T + j] * inv;
            if (a === 0) continue;
            const vOff = qBase + j * dh;
            const outOff = i * d + h * dh;
            for (let c = 0; c < dh; c++) this.attnOut[outOff + c] += a * this.v[vOff + c];
          }
        }
      }
      linearRows(this.tensor(p + 'proj.weight'), undefined, d, d, T, this.attnOut, this.proj);
      for (let i = 0; i < T * d; i++) this.x[i] += this.proj[i];

      // SwiGLU MLP: up выдаёт 2*hid значений на клетку — половина g, половина u.
      rmsNormRows(this.x, this.tensor(p + 'n2.weight'), this.y, T, d);
      linearRows(this.tensor(p + 'up.weight'), undefined, 2 * hid, d, T, this.y, this.up);
      for (let t = 0; t < T; t++) {
        const row = t * 2 * hid;
        const out = t * hid;
        for (let c = 0; c < hid; c++) {
          this.mlp[out + c] = silu(this.up[row + c]) * this.up[row + hid + c];
        }
      }
      linearRows(this.tensor(p + 'down.weight'), undefined, d, hid, T, this.mlp, this.proj);
      for (let i = 0; i < T * d; i++) this.x[i] += this.proj[i];
    }

    // Головы. Policy-логиты растут сильно, value-голова — в float32.
    rmsNormRows(this.x, this.tensor('norm.weight'), this.xn, T, d);
    linearRows(this.tensor('pq.weight'), this.tensor('pq.bias'), cfg.policy_dim, d, T, this.xn, this.pq);
    linearRows(this.tensor('pk.weight'), this.tensor('pk.bias'), cfg.policy_dim, d, T, this.xn, this.pk);
    const polScale = 1 / Math.sqrt(cfg.policy_dim);
    for (let i = 0; i < T; i++) {
      for (let j = 0; j < T; j++) {
        let s = 0;
        const pqOff = i * cfg.policy_dim;
        const pkOff = j * cfg.policy_dim;
        for (let c = 0; c < cfg.policy_dim; c++) s += this.pq[pqOff + c] * this.pk[pkOff + c];
        this.logits[i * 64 + j] = s * polScale;
      }
    }

    linearRows(this.tensor('v1.weight'), this.tensor('v1.bias'), cfg.value_dim, d, T, this.xn, this.v1);
    for (let i = 0; i < T * cfg.value_dim; i++) this.v1[i] = gelu(this.v1[i]);
    linearRows(this.tensor('v2.weight'), this.tensor('v2.bias'), 64, T * cfg.value_dim, 1, this.v1, this.v2);
    for (let i = 0; i < 64; i++) this.v2[i] = gelu(this.v2[i]);
    const v3w = this.tensor('v3.weight');
    let valueLogit = this.tensor('v3.bias')[0];
    for (let i = 0; i < 64; i++) valueLogit += v3w[i] * this.v2[i];

    return { logits: this.logits, valueLogit };
  }

  /** Geometric Attention Bias: сжатие доски в вектор и микс шаблонов внимания. */
  private computeGab(layer: number): void {
    const cfg = this.cfg;
    const p = `blocks.${layer}.gab.`;
    const pool = cfg.gab_pool;
    const groupDim = cfg.dim / pool;
    // Усреднение по каналам внутри каждой из pool групп на каждой клетке.
    this.gabZ.fill(0);
    for (let s = 0; s < 64; s++) {
      const sOff = s * cfg.dim;
      for (let g = 0; g < pool; g++) {
        let sum = 0;
        for (let c = 0; c < groupDim; c++) sum += this.y[sOff + g * groupDim + c];
        this.gabZ[s * pool + g] = sum / groupDim;
      }
    }
    linearRows(this.tensor(p + 'compress.weight'), this.tensor(p + 'compress.bias'), cfg.gab_hidden, 64 * pool, 1, this.gabZ, this.gabH);
    for (let i = 0; i < cfg.gab_hidden; i++) this.gabH[i] = gelu(this.gabH[i]);
    layerNormRows(this.gabH, this.tensor(p + 'norm1.weight'), this.tensor(p + 'norm1.bias'), this.gabH, 1, cfg.gab_hidden);
    linearRows(this.tensor(p + 'mix.weight'), this.tensor(p + 'mix.bias'), cfg.heads * cfg.gab_templates, cfg.gab_hidden, 1, this.gabH, this.gabM);
    for (let i = 0; i < this.gabM.length; i++) this.gabM[i] = gelu(this.gabM[i]);
    layerNormRows(this.gabM, this.tensor(p + 'norm2.weight'), this.tensor(p + 'norm2.bias'), this.gabM, cfg.heads, cfg.gab_templates);
    linearRows(this.tensor('templates.weight'), this.tensor('templates.bias'), 4096, cfg.gab_templates, cfg.heads, this.gabM, this.gabT);
  }
}

/** Загрузка конфига и весов из папки (например, '/models/pawn'). */
async function loadPawnModel(baseUrl: string): Promise<PawnModel> {
  const [cfgRes, wtRes] = await Promise.all([
    fetch(`${baseUrl}/pawn-1m.json`),
    fetch(`${baseUrl}/pawn-1m.safetensors`),
  ]);
  if (!cfgRes.ok) throw new Error(`Не удалось загрузить конфиг Pawn: ${cfgRes.status}`);
  if (!wtRes.ok) throw new Error(`Не удалось загрузить веса Pawn: ${wtRes.status}`);
  const cfg = { ...DEFAULT_PAWN_CONFIG, ...(JSON.parse(await cfgRes.text()) as Partial<PawnConfig>) };
  const tensors = parseSafetensors(await wtRes.arrayBuffer());
  return new PawnModel(cfg, tensors);
}

/** Результат оценки позиции нейросетью. */
interface PawnEval {
  /** Лучший ход в UCI среди переданных легальных ходов. */
  bestUci: string | null;
  /** Вероятность победы стороны, ходящей в позиции (0..1). */
  winProb: number;
  /** Логит value-головы (до сигмоиды). */
  valueLogit: number;
  /** Время подсчёта, мс. */
  timeMs: number;
}

/**
 * Один forward pass по позиции: лучший ход из списка легальных + оценка.
 * Превращения кроме ферзя в модель не идут (как в pawn/engine.py).
 */
function evalFen(model: PawnModel, fen: string, legalUci: string[]): PawnEval {
  const started = Date.now();
  const input = encodeFen(fen);
  const { logits, valueLogit } = model.forward(input);
  let bestUci: string | null = null;
  let best = -Infinity;
  for (const uci of legalUci) {
    const idx = uciToIdx(uci, input.flip);
    const s = logits[idx];
    if (s > best) {
      best = s;
      bestUci = uci;
    }
  }
  const winProb = 1 / (1 + Math.exp(-valueLogit));
  return { bestUci, winProb, valueLogit, timeMs: Date.now() - started };
}

// ---------- Протокол воркера ----------

const ctx = self as unknown as {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent) => void) | null;
};

let model: PawnModel | null = null;
let loading: Promise<void> | null = null;

function ensureModel(baseUrl: string): Promise<void> {
  if (!loading) {
    loading = loadPawnModel(baseUrl)
      .then((m) => {
        model = m;
      })
      .catch((err: unknown) => {
        // Позволяем повторить загрузку при следующем запросе.
        loading = null;
        throw err;
      });
  }
  return loading;
}

ctx.onmessage = (event: MessageEvent) => {
  const msg = event.data as { type?: string; id?: number; fen?: string; legal?: string[]; baseUrl?: string };
  if (!msg || typeof msg.type !== 'string') return;
  const id = msg.id ?? 0;
  const baseUrl = msg.baseUrl ?? '/models/pawn';

  if (msg.type === 'preload') {
    ensureModel(baseUrl)
      .then(() => ctx.postMessage({ type: 'ready', id }))
      .catch((err: unknown) => {
        ctx.postMessage({
          type: 'error',
          id,
          message: err instanceof Error ? err.message : 'Не удалось загрузить модель Pawn',
        });
      });
    return;
  }

  if (msg.type === 'eval' && msg.fen) {
    ensureModel(baseUrl)
      .then(() => {
        if (!model) throw new Error('Модель Pawn не загружена');
        const result = evalFen(model, msg.fen ?? '', msg.legal ?? []);
        ctx.postMessage({ type: 'result', id, ...result });
      })
      .catch((err: unknown) => {
        ctx.postMessage({
          type: 'error',
          id,
          message: err instanceof Error ? err.message : 'Ошибка движка Pawn',
        });
      });
  }
};
