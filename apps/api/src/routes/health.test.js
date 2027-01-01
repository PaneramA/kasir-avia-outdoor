import { describe, expect, it, vi } from 'vitest';
import { prisma } from '../data/prisma.js';
import { healthRoute } from './health.js';

function createResponse() {
  return {
    writableEnded: false,
    destroyed: false,
    setHeader: vi.fn(),
    writeHead: vi.fn(),
    end: vi.fn(),
  };
}

describe('healthRoute', () => {
  it('returns false synchronously for non-health paths or non-GET methods', () => {
    const res = createResponse();

    expect(healthRoute({ method: 'POST', url: '/health' }, res)).toBe(false);
    expect(healthRoute({ method: 'GET', url: '/api/items' }, res)).toBe(false);
    expect(healthRoute({ method: 'GET', url: '/health/details' }, res)).toBe(false);
    expect(healthRoute({ method: 'GET', url: 'http://[::1' }, res)).toBe(false);
    expect(res.writeHead).not.toHaveBeenCalled();
    expect(res.end).not.toHaveBeenCalled();
  });

  it('matches /health and query strings like /health?check=1 and returns 200 when DB probe succeeds', async () => {
    const req = { method: 'GET', url: '/health?check=1' };
    const res = createResponse();
    const checkDatabase = vi.fn().mockResolvedValue([{ '?column?': 1 }]);

    const handled = healthRoute(req, res, { checkDatabase });
    expect(handled).toBe(true);

    await vi.waitFor(() => {
      expect(res.end).toHaveBeenCalledTimes(1);
    });

    expect(checkDatabase).toHaveBeenCalledTimes(1);
    expect(res.writeHead).toHaveBeenCalledWith(200, expect.any(Object));
    const body = JSON.parse(res.end.mock.calls[0][0]);
    expect(body).toMatchObject({
      ok: true,
      service: 'avia-api',
      database: 'ok',
    });
    expect(typeof body.timestamp).toBe('string');
  });

  it('returns 503 with database error payload when DB probe rejects', async () => {
    const req = { method: 'GET', url: '/health' };
    const res = createResponse();
    const checkDatabase = vi.fn().mockRejectedValue(new Error('connection refused'));

    const handled = healthRoute(req, res, { checkDatabase });
    expect(handled).toBe(true);

    await vi.waitFor(() => {
      expect(res.end).toHaveBeenCalledTimes(1);
    });

    expect(res.writeHead).toHaveBeenCalledWith(503, expect.any(Object));
    const body = JSON.parse(res.end.mock.calls[0][0]);
    expect(body).toMatchObject({
      ok: false,
      service: 'avia-api',
      database: 'error',
    });
    expect(typeof body.timestamp).toBe('string');
  });

  it('skips writing response if the socket already closed before the DB probe finishes', async () => {
    const req = { method: 'GET', url: '/health' };
    const res = createResponse();
    let resolveProbe;
    const checkDatabase = vi.fn(
      () => new Promise((resolve) => {
        resolveProbe = resolve;
      }),
    );

    expect(healthRoute(req, res, { checkDatabase })).toBe(true);
    res.destroyed = true;
    resolveProbe();
    await Promise.resolve();
    await Promise.resolve();

    expect(res.writeHead).not.toHaveBeenCalled();
    expect(res.end).not.toHaveBeenCalled();
  });

  it('uses prisma.$queryRaw by default when checkDatabase option is omitted', async () => {
    const req = { method: 'GET', url: '/health' };
    const res = createResponse();
    const queryRawSpy = vi.spyOn(prisma, '$queryRaw').mockResolvedValue([{ '?column?': 1 }]);

    try {
      expect(healthRoute(req, res)).toBe(true);
      await vi.waitFor(() => {
        expect(res.end).toHaveBeenCalledTimes(1);
      });
      expect(queryRawSpy).toHaveBeenCalledTimes(1);
      expect(res.writeHead).toHaveBeenCalledWith(200, expect.any(Object));
      expect(JSON.parse(res.end.mock.calls[0][0])).toMatchObject({
        ok: true,
        service: 'avia-api',
        database: 'ok',
      });
    } finally {
      queryRawSpy.mockRestore();
    }
  });
});
