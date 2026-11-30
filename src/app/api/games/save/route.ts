// Сохранение проанализированной партии пользователя.
// POST /api/games  { pgn, white?, black?, result?, opening?, analysis?, analyzed? }
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth/session';
import { rateLimit } from '@/lib/rate-limit';
import { verifyCsrfToken } from '@/lib/csrf';

export const dynamic = 'force-dynamic';

// Ограничения: PGN до 512 КБ, анализ до 2 МБ JSON (достаточно для ~300 ходов с PV).
const MAX_PGN = 512 * 1024;
const MAX_ANALYSIS = 2 * 1024 * 1024;

const schema = z.object({
  pgn: z.string().min(1).max(MAX_PGN),
  white: z.string().max(200).optional(),
  black: z.string().max(200).optional(),
  result: z.string().max(10).optional(),
  opening: z.string().max(300).nullable().optional(),
  analysis: z.string().max(MAX_ANALYSIS).nullable().optional(),
  analyzed: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  if (!(await verifyCsrfToken(req.headers))) {
    return NextResponse.json({ error: 'CSRF-токен неверен' }, { status: 403 });
  }

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'Не авторизован' }, { status: 401 });

  // Не более 30 сохранений в 5 минут на пользователя.
  if (!rateLimit(`games-save:${user.id}`, 30, 5 * 60 * 1000)) {
    return NextResponse.json({ error: 'Слишком много запросов. Попробуйте позже.' }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Некорректный JSON' }, { status: 400 });
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Некорректные данные партии' }, { status: 400 });
  }

  const db = getDb();
  const { pgn, white, black, result, opening, analysis, analyzed } = parsed.data;

  try {
    const game = await db.game.create({
      data: {
        userId: user.id,
        pgn,
        white: white ?? '',
        black: black ?? '',
        result: result ?? '*',
        opening: opening ?? null,
        analysis: analysis ?? null,
        analyzed: analyzed ?? false,
      },
      select: { id: true, createdAt: true },
    });
    return NextResponse.json({ game }, { status: 201 });
  } catch (err) {
    console.error('Ошибка сохранения партии:', err);
    return NextResponse.json({ error: 'Не удалось сохранить партию' }, { status: 500 });
  }
}
