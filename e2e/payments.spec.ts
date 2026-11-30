// E2E: mock-оплата Pro-подписки и вебхук с секретом.
import { test, expect } from '@playwright/test';
import { postWithCsrf, registerUser } from './helpers';

test.describe('payments', () => {
  test('mock-оплата активирует Pro-подписку', async ({ request }) => {
    await registerUser(request);

    // Создаём mock-платёж.
    const create = await postWithCsrf(request, '/api/payments/create', { tariffId: 'pro_monthly', provider: 'mock' });
    expect(create.ok()).toBeTruthy();
    const createData = await create.json();
    expect(createData.status).toBe('succeeded');
    expect(createData.activated).toBe(true);

    // Подписка стала Pro.
    const sub = await request.get('/api/payments/subscription');
    expect(sub.ok()).toBeTruthy();
    const subData = await sub.json();
    expect(subData.subscription?.plan ?? subData.plan).toBe('pro');

    // Заказ появился в истории.
    const orders = await request.get('/api/payments/orders');
    const ordersData = await orders.json();
    expect(ordersData.orders?.length).toBeGreaterThan(0);
    expect(ordersData.orders[0].status).toBe('succeeded');
  });

  test('вебхук без секрета отклоняется, с секретом — подтверждает заказ', async ({ request }) => {
    await registerUser(request);

    // Создаём платёж реального провайдера нельзя (нет ключей), поэтому
    // проверяем вебхук на несуществующем заказе: важен факт проверки секрета.
    const noSecret = await request.post('/api/payments/webhook', {
      data: { id: 'nonexistent', status: 'confirmed' },
    });
    // В тестовом окружении секрет задан (PAYMENT_WEBHOOK_SECRET в playwright.config),
    // поэтому без токена должно быть 401.
    expect(noSecret.status()).toBe(401);

    const withSecret = await request.post('/api/payments/webhook?token=e2e-test-webhook-secret', {
      data: { id: 'nonexistent', status: 'confirmed' },
    });
    // Секрет верный, но заказ не найден.
    expect(withSecret.status()).toBe(404);
  });

  test('неавторизованный не может создать платёж', async ({ request }) => {
    const create = await postWithCsrf(request, '/api/payments/create', { provider: 'mock' });
    expect(create.status()).toBe(401);
  });
});
