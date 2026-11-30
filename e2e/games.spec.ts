// E2E: сохранение партий (модель Game) — список, сохранение, доступ, удаление.
import { test, expect } from '@playwright/test';
import { registerUser, postWithCsrf, deleteWithCsrf, SAMPLE_PGN } from './helpers';

test.describe('games', () => {
  test('сохранение -> список -> получение -> удаление', async ({ request }) => {
    await registerUser(request);

    // Сохраняем партию с анализом.
    const save = await postWithCsrf(request, '/api/games/save', {
      pgn: SAMPLE_PGN,
      white: 'Tester',
      black: 'Engine',
      result: '1-0',
      opening: 'Ruy Lopez',
      analysis: JSON.stringify({ analyses: [null], moveMeta: [], summary: null, opening: 'Ruy Lopez' }),
      analyzed: true,
    });
    expect(save.status()).toBe(201);
    const saveData = await save.json();
    const gameId = saveData.game.id as string;
    expect(gameId).toBeTruthy();

    // Появился в списке.
    const list = await request.get('/api/games');
    const listData = await list.json();
    expect(listData.games?.length).toBe(1);
    expect(listData.games[0].white).toBe('Tester');
    expect(listData.games[0].analyzed).toBe(true);
    // В списке нет pgn (лёгкий ответ).
    expect(listData.games[0].pgn).toBeUndefined();

    // Получение целиком.
    const one = await request.get(`/api/games/${gameId}`);
    expect(one.ok()).toBeTruthy();
    const oneData = await one.json();
    expect(oneData.game.pgn).toContain('E2E Test Game');
    expect(oneData.game.analysis).toBeTruthy();

    // Удаление.
    const del = await deleteWithCsrf(request, `/api/games/${gameId}`);
    expect(del.ok()).toBeTruthy();
    const gone = await request.get(`/api/games/${gameId}`);
    expect(gone.status()).toBe(404);
  });

  test('чужую партию получить нельзя', async ({ request, browser }) => {
    await registerUser(request);
    const save = await postWithCsrf(request, '/api/games/save', { pgn: SAMPLE_PGN });
    const gameId = (await save.json()).game.id as string;

    // Второй пользователь в отдельном контексте не видит чужую партию.
    const other = await browser.newContext();
    const otherReq = other.request;
    await registerUser(otherReq);
    const res = await otherReq.get(`/api/games/${gameId}`);
    expect(res.status()).toBe(404);
    await other.close();
  });

  test('неавторизованный не может сохранить партию', async ({ request }) => {
    const save = await postWithCsrf(request, '/api/games/save', { pgn: SAMPLE_PGN });
    expect(save.status()).toBe(401);
  });

  test('некорректный PGN отклоняется валидацией', async ({ request }) => {
    await registerUser(request);
    const bad = await postWithCsrf(request, '/api/games/save', { pgn: '' });
    expect(bad.status()).toBe(400);
  });
});
