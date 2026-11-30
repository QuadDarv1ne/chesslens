// Клиентский сервис для сохранённых партий (обёртки над /api/games).
import { csrfFetch } from '@/lib/csrf-client';

/** Метаданные партии из списка (без pgn и analysis). */
export interface GameListItem {
  id: string;
  white: string;
  black: string;
  result: string;
  opening: string | null;
  analyzed: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Полная партия с анализом. */
export interface GameFull extends GameListItem {
  pgn: string;
  analysis: string | null;
}

/** Пayload для сохранения партии с анализом. */
export interface SaveGamePayload {
  pgn: string;
  white?: string;
  black?: string;
  result?: string;
  opening?: string | null;
  analysis?: string | null;
  analyzed?: boolean;
}

/** Список партий пользователя (новые сверху). */
export async function listGames(limit = 20): Promise<GameListItem[]> {
  const res = await fetch(`/api/games?limit=${limit}`);
  if (!res.ok) return [];
  const data = await res.json();
  return data.games ?? [];
}

/** Загрузить партию целиком (pgn + analysis). */
export async function getGame(id: string): Promise<GameFull | null> {
  const res = await fetch(`/api/games/${id}`);
  if (!res.ok) return null;
  const data = await res.json();
  return data.game ?? null;
}

/** Сохранить партию. Возвращает id или null. */
export async function saveGame(payload: SaveGamePayload): Promise<string | null> {
  const res = await csrfFetch('/api/games/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) return null;
  const data = await res.json();
  return data.game?.id ?? null;
}

/** Удалить партию. */
export async function deleteGame(id: string): Promise<boolean> {
  const res = await csrfFetch(`/api/games/${id}`, { method: 'DELETE' });
  return res.ok;
}
