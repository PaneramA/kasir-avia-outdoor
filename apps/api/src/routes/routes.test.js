import { Readable } from 'node:stream';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../data/prisma.js';
import { apiRoute, isSafeClientErrorMessage } from './api.js';
import { healthRoute } from './health.js';

function createResponse() {
  return { setHeader: vi.fn(), writeHead: vi.fn(), end: vi.fn() };
}

afterAll(async () => {
  await prisma.$disconnect();
});

describe('top-level API routes', () => {
  it('exposes only recognized business errors to clients', () => {
    expect(isSafeClientErrorMessage('Stock must be a number >= 0')).toBe(true);
    expect(isSafeClientErrorMessage('Rental already returned')).toBe(true);
    expect(isSafeClientErrorMessage('Calendar range requires startDate and endDate')).toBe(true);
    expect(isSafeClientErrorMessage('Pembayaran nanti tidak boleh memiliki nominal pembayaran.')).toBe(true);
    expect(isSafeClientErrorMessage('Nominal pembayaran melebihi total sewa.')).toBe(true);
    expect(isSafeClientErrorMessage('Nominal DP harus lebih kecil dari total sewa.')).toBe(true);
    expect(isSafeClientErrorMessage('Nominal pembayaran lunas harus sama dengan total sewa.')).toBe(true);
    expect(isSafeClientErrorMessage('Tanggal pembayaran awal tidak valid.')).toBe(true);
    expect(isSafeClientErrorMessage('Persentase diskon harus antara 0 sampai 100.')).toBe(true);
    expect(isSafeClientErrorMessage('Nominal diskon tidak boleh melebihi subtotal sewa.')).toBe(true);
    expect(isSafeClientErrorMessage('Durasi sewa harus minimal 0.5 hari dengan kelipatan 0.5.')).toBe(true);
    expect(isSafeClientErrorMessage('Prisma transaction failed at db.internal:5432')).toBe(false);
    expect(isSafeClientErrorMessage('Unexpected invariant details')).toBe(false);
  });

  it('requires authentication for /api/schema', async () => {
    const req = { method: 'GET', url: '/api/schema', headers: {} };
    const res = createResponse();
    const handled = await apiRoute(req, res, {
      jwtSecret: 'test-jwt-secret-with-at-least-thirty-two-characters',
    });

    expect(handled).toBe(true);
    expect(res.writeHead).toHaveBeenCalledWith(401, expect.any(Object));
  });

  it('keeps public registration removed', async () => {
    const req = { method: 'POST', url: '/api/auth/register', headers: {} };
    const res = createResponse();
    const handled = await apiRoute(req, res, {});

    expect(handled).toBe(true);
    expect(res.writeHead).toHaveBeenCalledWith(404, expect.any(Object));
    expect(res.end.mock.calls[0][0]).toContain('Route not found');
  });

  it('returns service health without authentication', async () => {
    const req = { method: 'GET', url: '/health' };
    const res = createResponse();
    expect(healthRoute(req, res, { checkDatabase: async () => {} })).toBe(true);
    await vi.waitFor(() => {
      expect(res.writeHead).toHaveBeenCalledWith(200, expect.any(Object));
    });
    expect(JSON.parse(res.end.mock.calls[0][0])).toMatchObject({ ok: true, service: 'avia-api', database: 'ok' });
  });

  it('returns 413 when a request body exceeds the configured limit', async () => {
    const req = Readable.from([Buffer.from('123456')]);
    req.method = 'POST';
    req.url = '/api/auth/login';
    req.headers = {};
    req.socket = { remoteAddress: '127.0.0.1' };
    const res = createResponse();

    await apiRoute(req, res, {
      requestBodyLimitBytes: 5,
      requestBodyTimeoutMs: 100,
      loginRateLimitWindowMs: 60_000,
      loginRateLimitBlockMs: 60_000,
      loginRateLimitMaxAttempts: 5,
      loginRateLimitMaxBuckets: 100,
      trustProxy: false,
    });

    expect(res.writeHead).toHaveBeenCalledWith(413, expect.any(Object));
    expect(res.end.mock.calls[0][0]).toContain('Request body too large');
  });
});
