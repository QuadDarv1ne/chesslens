// Получение и удаление конкретной сохранённой партии.
// GET /api/games/[id] — полные данные, включая анализ.
// DELETE /api/games/[id] — удалить партию.

import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth/session';
import { verifyCsrfToken } from '@/lib/csrf';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/** Проверяет, что id похож на cuid и принадлежит текущему пользователю. */
async function findOwnGame(db: ReturnType<typeof getDb>, id: string, userId: string) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return null;
  return db.game.findFirst({ where: { id, userId } });
}

export async function GET(_req: NextRequest, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'Не авторизован' }, { status: 401 });

  const { id } = await params;
  const db = getDb();
  const game = await findOwnGame(db, id, user.id);
  if (!game) return NextResponse.json({ error: 'Партия не найдена' }, { status: 404 });

  return NextResponse.json({ game });
}

export async function DELETE(req: NextRequest, { params }: Params) {
  if (!(await verifyCsrfToken(req.headers))) {
    return NextResponse.json({ error: 'CSRF-токен неверен' }, { status: 403 });
  }

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'Не авторизован' }, { status: 401 });

  const { id } = await params;
  const db = getDb();

  try {
    const deleted = await db.game.deleteMany({ where: { id, userId: user.id } });
    if (deleted.count === 0) {
      return NextResponse.json({ error: 'Партия не найдена' }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'Не удалось удалить партию' }, { status: 500 });
  }
}
