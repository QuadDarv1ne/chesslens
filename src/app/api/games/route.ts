// Список сохранённых партий пользователя.
// GET /api/games?limit=20 — метаданные без анализа (лёгкий ответ для списка).
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

const MAX_LIMIT = 100;

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'Не авторизован' }, { status: 401 });

  const parsed = parseInt(req.nextUrl.searchParams.get('limit') ?? '20', 10);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number.isNaN(parsed) ? 20 : parsed));

  const db = getDb();
  const games = await db.game.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: {
      id: true,
      white: true,
      black: true,
      result: true,
      opening: true,
      analyzed: true,
      createdAt: true,
      updatedAt: true,
      // pgn не отдаём в списке: он может быть большим, а для списка не нужен.
    },
  });

  return NextResponse.json({ games });
}
