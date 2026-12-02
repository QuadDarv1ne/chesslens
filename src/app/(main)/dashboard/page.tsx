'use client';

// Личный кабинет.
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CreditCard, CheckCircle, XCircle, Loader2, ArrowLeft, RefreshCw, Swords, Trash2, Eye } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { invalidateUser, useUserState } from '@/components/auth/user-menu';
import { TARIFFS } from '@/lib/payments/tariffs';
import { listGames, deleteGame, GameListItem } from '@/lib/games-client';
import { csrfFetch } from '@/lib/csrf-client';
import { toast } from 'sonner';

interface Order {
  id: string;
  provider: string;
  plan: string;
  tariffId: string | null;
  amount: number;
  currency: string;
  status: string;
  paidAt: string | null;
  createdAt: string;
}

function getTariffName(tariffId: string | null): string {
  if (!tariffId) return 'Pro';
  return TARIFFS.find((t) => t.id === tariffId)?.name ?? tariffId;
}

export default function DashboardPage() {
  const router = useRouter();
  const { user, subscription, loaded, refresh } = useUserState();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  // Статус возврата с оплаты читаем один раз при монтировании (ленивый
  // инициализатор — без setState в эффекте).
  const [paymentStatus, setPaymentStatus] = useState<'processing' | 'success' | null>(() => {
    if (typeof window === 'undefined') return null;
    const p = new URLSearchParams(window.location.search).get('payment');
    return p ? (p === 'success' ? 'success' : 'processing') : null;
  });
  const [games, setGames] = useState<GameListItem[]>([]);
  const [gamesLoading, setGamesLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  const loadGames = useCallback(async () => {
    try {
      const list = await listGames(50);
      // В промисе, не синхронно в теле эффекта (react-hooks/set-state-in-effect).
      setGames(list);
    } catch {
      // ignore
    } finally {
      setGamesLoading(false);
    }
  }, []);

  const handleDeleteGame = useCallback(async (id: string) => {
    setDeletingId(id);
    try {
      if (await deleteGame(id)) {
        setGames((prev) => prev.filter((g) => g.id !== id));
        toast.success('Партия удалена');
      } else {
        toast.error('Не удалось удалить партию');
      }
    } finally {
      setDeletingId(null);
    }
  }, []);

  const handleDeleteAccount = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setDeleteError('');
    setDeletingAccount(true);

    try {
      const response = await csrfFetch('/api/auth/account', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: deletePassword }),
      });

      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        const message =
          typeof payload === 'object' &&
          payload !== null &&
          'error' in payload &&
          typeof payload.error === 'string'
            ? payload.error
            : 'Не удалось удалить аккаунт';
        setDeleteError(message);
        return;
      }

      invalidateUser();
      toast.success('Аккаунт удалён');
      router.replace('/');
    } catch {
      setDeleteError('Не удалось подключиться к серверу. Попробуйте ещё раз.');
    } finally {
      setDeletingAccount(false);
    }
  };

  const openGame = useCallback(
    (id: string) => {
      router.push(`/?game=${encodeURIComponent(id)}`);
    },
    [router],
  );

  const loadOrders = useCallback(async () => {
    try {
      const ordersRes = await fetch('/api/payments/orders');
      if (ordersRes.ok) {
        const data = await ordersRes.json();
        setOrders(data.orders ?? []);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Оба загрузчика сначала await (сеть), setState — уже не синхронно в эффекте.
      await loadOrders();
      if (cancelled) return;
      await loadGames();
    })();
    return () => {
      cancelled = true;
    };
  }, [loadOrders, loadGames]);

  useEffect(() => {
    // Автоскрытие баннера статуса оплаты через 10 секунд.
    if (!paymentStatus) return;
    const clear = setTimeout(() => setPaymentStatus(null), 10000);
    return () => clearTimeout(clear);
  }, [paymentStatus]);

  // При возврате с оплаты обновляем данные кабинета (после await — не синхронно).
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('payment');
    if (!p) return;
    let cancelled = false;
    (async () => {
      await refresh();
      if (!cancelled) await loadOrders();
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh, loadOrders]);

  const isPro = subscription?.plan === 'pro' && subscription?.status === 'active';

  const formatPrice = (amount: number) => {
    return `${(amount / 100).toFixed(0)} ₽`;
  };

  const formatDate = (d: string | null) => {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('ru-RU');
  };

  const statusBadge = (status: string) => {
    switch (status) {
      case 'succeeded':
        return <Badge variant="default" className="bg-emerald-600">Оплачен</Badge>;
      case 'pending':
        return <Badge variant="secondary">Ожидает</Badge>;
      case 'canceled':
        return <Badge variant="outline">Отменён</Badge>;
      case 'failed':
        return <Badge variant="destructive">Ошибка</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  if (!loaded) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 text-center">
        <h1 className="mb-4 text-2xl font-bold">Доступ запрещён</h1>
        <p className="mb-6 text-muted-foreground">Войдите в аккаунт для доступа к личному кабинету</p>
        <Button onClick={() => router.push('/login')}>
          <CreditCard className="mr-2 h-4 w-4" />
          Войти
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <div className="mb-6 flex items-center gap-3">
        <a href="/" className="text-sm text-muted-foreground hover:underline flex items-center gap-1">
          <ArrowLeft className="h-3 w-3" />
          На главную
        </a>
        <h1 className="text-2xl font-bold">Личный кабинет</h1>
      </div>

      {/* Статус оплаты */}
      {paymentStatus === 'processing' && (
        <div className="mb-6 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 flex items-center gap-2 text-amber-700">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span className="text-sm">Оплата обрабатывается. Обновляем данные...</span>
        </div>
      )}

      {paymentStatus === 'success' && (
        <div className="mb-6 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 flex items-center gap-2 text-emerald-700">
          <CheckCircle className="h-4 w-4" />
          <span className="text-sm">Оплата успешно проведена!</span>
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        {/* Профиль */}
        <Card>
          <CardHeader>
            <CardTitle>Профиль</CardTitle>
            <CardDescription>Информация об аккаунте</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <span className="text-sm text-muted-foreground">Имя:</span>
              <p className="font-medium">{user.name || 'Не указано'}</p>
            </div>
            <div>
              <span className="text-sm text-muted-foreground">Email:</span>
              <p className="font-medium">{user.email}</p>
            </div>
            <div>
              <span className="text-sm text-muted-foreground">Дата регистрации:</span>
              <p className="font-medium">{formatDate(user.createdAt)}</p>
            </div>
          </CardContent>
        </Card>

        {/* Подписка */}
        <Card>
          <CardHeader>
            <CardTitle>Подписка</CardTitle>
            <CardDescription>Текущий тариф и статус</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">Тариф:</span>
              <span className="font-medium">{isPro ? 'Pro' : 'Free'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">Статус:</span>
              {isPro ? (
                <CheckCircle className="h-4 w-4 text-emerald-600" />
              ) : (
                <XCircle className="h-4 w-4 text-muted-foreground" />
              )}
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">Истекает:</span>
              <span className="font-medium">{formatDate(subscription?.expiresAt ?? null)}</span>
            </div>
            <Button className="w-full" variant={isPro ? 'outline' : 'default'} onClick={() => router.push('/pricing')}>
              {isPro ? 'Продлить Pro' : 'Перейти на Pro'}
            </Button>
          </CardContent>
        </Card>

        {/* История платежей */}
        <Card className="md:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>История платежей</CardTitle>
              <CardDescription>Все ваши транзакции</CardDescription>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => { loadOrders(); refresh(); }}
              title="Обновить"
              disabled={loading}
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </Button>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : orders.length === 0 ? (
              <div className="py-8 text-center text-sm text-muted-foreground">
                У вас пока нет платежей
                <Button className="ml-4" variant="link" onClick={() => router.push('/pricing')}>
                  Перейти к тарифам
                </Button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b">
                      <th className="pb-2 text-left font-medium text-muted-foreground">Дата</th>
                      <th className="pb-2 text-left font-medium text-muted-foreground">Тариф</th>
                      <th className="pb-2 text-left font-medium text-muted-foreground">Сумма</th>
                      <th className="pb-2 text-left font-medium text-muted-foreground">Провайдер</th>
                      <th className="pb-2 text-left font-medium text-muted-foreground">Статус</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((order) => (
                      <tr key={order.id} className="border-b last:border-0">
                        <td className="py-3">{formatDate(order.createdAt)}</td>
                        <td className="py-3">{getTariffName(order.tariffId)}</td>
                        <td className="py-3">{formatPrice(order.amount)}</td>
                        <td className="py-3 capitalize">{order.provider === 'ozonpay' ? 'Ozon Pay' : order.provider}</td>
                        <td className="py-3">{statusBadge(order.status)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Мои партии */}
        <Card className="md:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Мои партии</CardTitle>
              <CardDescription>Сохранённые анализы — откройте, чтобы продолжить разбор</CardDescription>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={loadGames}
              title="Обновить"
              disabled={gamesLoading}
            >
              <RefreshCw className={`h-4 w-4 ${gamesLoading ? 'animate-spin' : ''}`} />
            </Button>
          </CardHeader>
          <CardContent>
            {gamesLoading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : games.length === 0 ? (
              <div className="py-8 text-center text-sm text-muted-foreground">
                У вас пока нет сохранённых партий
                <Button className="ml-4" variant="link" onClick={() => router.push('/')}>
                  Проанализировать партию
                </Button>
              </div>
            ) : (
              <div className="space-y-1.5">
                {games.map((g) => (
                  <div
                    key={g.id}
                    className="group flex items-center justify-between gap-3 rounded-lg border border-border bg-panel-soft px-3 py-2.5 transition-colors hover:border-emerald-600/50"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-sm">
                        <Swords className="h-3.5 w-3.5 shrink-0 text-emerald-600 night:text-emerald-500" />
                        <span className="truncate font-medium">
                          {g.white || 'Белые'} <span className="text-muted-foreground">{g.result}</span> {g.black || 'Чёрные'}
                        </span>
                        {g.analyzed ? (
                          <Badge variant="secondary" className="shrink-0 text-[10px]">анализ</Badge>
                        ) : null}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">
                        {formatDate(g.createdAt)}
                        {g.opening ? ` · ${g.opening}` : ''}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button variant="ghost" size="sm" onClick={() => openGame(g.id)} title="Открыть разбор">
                        <Eye className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleDeleteGame(g.id)}
                        disabled={deletingId === g.id}
                        title="Удалить"
                        className="text-destructive hover:text-destructive"
                      >
                        {deletingId === g.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Trash2 className="h-4 w-4" />
                        )}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6 border-destructive/30">
        <CardHeader>
          <CardTitle>Удаление аккаунта</CardTitle>
          <CardDescription>
            Аккаунт, сохранённые партии, подписка, история платежей и все сессии будут удалены без возможности восстановления.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Dialog
            open={deleteDialogOpen}
            onOpenChange={(open) => {
              setDeleteDialogOpen(open);
              if (!open) {
                setDeletePassword('');
                setDeleteError('');
              }
            }}
          >
            <Button
              type="button"
              variant="destructive"
              onClick={() => setDeleteDialogOpen(true)}
            >
              <Trash2 />
              Удалить аккаунт
            </Button>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Удалить аккаунт навсегда?</DialogTitle>
                <DialogDescription>
                  Это действие нельзя отменить. Для подтверждения введите пароль от аккаунта.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleDeleteAccount}>
                <div className="space-y-2">
                  <Label htmlFor="delete-account-password">Текущий пароль</Label>
                  <Input
                    id="delete-account-password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={deletePassword}
                    onChange={(event) => {
                      setDeletePassword(event.target.value);
                      setDeleteError('');
                    }}
                    aria-invalid={Boolean(deleteError)}
                    aria-describedby={deleteError ? 'delete-account-error' : 'delete-account-password-help'}
                  />
                  <p id="delete-account-password-help" className="text-sm text-muted-foreground">
                    Удаление также завершит все активные сессии.
                  </p>
                  {deleteError && (
                    <p id="delete-account-error" role="alert" className="text-sm text-destructive">
                      {deleteError}
                    </p>
                  )}
                </div>
                <DialogFooter className="mt-6">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setDeleteDialogOpen(false)}
                    disabled={deletingAccount}
                  >
                    Отмена
                  </Button>
                  <Button type="submit" variant="destructive" disabled={deletingAccount}>
                    {deletingAccount ? (
                      <>
                        <Loader2 className="animate-spin" />
                        Удаление...
                      </>
                    ) : (
                      'Удалить навсегда'
                    )}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </CardContent>
      </Card>
    </div>
  );
}
