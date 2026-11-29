// Выход из аккаунта.
// POST /api/auth/logout
import { NextRequest, NextResponse } from 'next/server';
import { destroySession } from '@/lib/auth/session';
import { verifyCsrfToken } from '@/lib/csrf';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!(await verifyCsrfToken(req.headers))) {
    return NextResponse.json({ error: 'CSRF-токен неверен' }, { status: 403 });
  }
  await destroySession();
  return NextResponse.json({ ok: true });
}
