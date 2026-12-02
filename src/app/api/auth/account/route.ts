// Удаление текущего аккаунта.
// DELETE /api/auth/account { password }

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/lib/db';
import { destroySession, getCurrentUser } from '@/lib/auth/session';
import { verifyPassword } from '@/lib/auth/password';
import { verifyCsrfToken } from '@/lib/csrf';
import { rateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const schema = z.object({
  password: z.string().min(1).max(128),
});

export async function DELETE(req: NextRequest) {
  if (!(await verifyCsrfToken(req.headers))) {
    return NextResponse.json({ error: 'CSRF-токен неверен' }, { status: 403 });
  }

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'Не авторизован' }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Некорректный JSON' }, { status: 400 });
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Введите текущий пароль' }, { status: 400 });
  }

  if (!rateLimit(`delete-account:${user.id}`, 5, 15 * 60 * 1000)) {
    return NextResponse.json({ error: 'Слишком много попыток. Попробуйте позже.' }, { status: 429 });
  }

  const db = getDb();
  const account = await db.user.findUnique({
    where: { id: user.id },
    select: { passwordHash: true },
  });
  if (!account) return NextResponse.json({ error: 'Не авторизован' }, { status: 401 });

  if (!(await verifyPassword(parsed.data.password, account.passwordHash))) {
    return NextResponse.json({ error: 'Неверный пароль' }, { status: 401 });
  }

  await db.user.delete({ where: { id: user.id } });
  await destroySession();

  return NextResponse.json({ ok: true });
}
