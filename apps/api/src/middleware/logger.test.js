import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachRequestLogger } from './logger.js';

describe('request logger', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs production-safe request metadata without query values', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const req = { method: 'GET', url: '/api/customers?q=secret-phone' };
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      __aviaResponseBytes: 42,
    });

    attachRequestLogger(req, res, { enabled: true });
    res.emit('finish');

    expect(log).toHaveBeenCalledWith(expect.stringContaining('GET /api/customers -> 200'));
    expect(log.mock.calls.flat().join(' ')).not.toContain('secret-phone');
  });

  it('does not log when disabled', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const req = { method: 'GET', url: '/api/items' };
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      writableEnded: false,
    });

    attachRequestLogger(req, res, { enabled: false });
    res.emit('finish');
    res.emit('close');

    expect(log).not.toHaveBeenCalled();
  });

  it('logs aborted requests once when close fires before response ends', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const req = { method: 'POST', url: '/api/rentals?secret=1' };
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      writableEnded: false,
    });

    attachRequestLogger(req, res, { enabled: true });
    res.emit('close');
    res.emit('finish');
    res.emit('close');

    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^\[api\] POST \/api\/rentals -> ABORTED \(\d+ms\)$/));
    expect(log.mock.calls.flat().join(' ')).not.toContain('secret=1');
  });

  it('logs exactly once when finish is followed by close', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const req = { method: 'GET', url: '/health' };
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      writableEnded: false,
      __aviaResponseBytes: 64,
    });

    attachRequestLogger(req, res, { enabled: true });
    res.writableEnded = true;
    res.emit('finish');
    res.emit('close');

    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('GET /health -> 200'));
  });

  it('does not log ABORTED on close when response has already writableEnded', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const req = { method: 'GET', url: '/health' };
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      writableEnded: true,
    });

    attachRequestLogger(req, res, { enabled: true });
    res.emit('close');

    expect(log).not.toHaveBeenCalled();
  });

  it('falls back to content-length header when __aviaResponseBytes is unset and preserves explicit zero', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const req = { method: 'GET', url: '/uploads/item-images/t1/i1/thumb.webp' };
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      getHeader: vi.fn((name) => (name === 'content-length' ? '512' : undefined)),
    });

    attachRequestLogger(req, res, { enabled: true });
    res.emit('finish');

    expect(log).toHaveBeenCalledWith(expect.stringContaining('200 ('));
    expect(log).toHaveBeenCalledWith(expect.stringContaining(', 512b)'));

    const resZero = Object.assign(new EventEmitter(), {
      statusCode: 204,
      __aviaResponseBytes: 0,
      getHeader: vi.fn(() => '999'),
    });
    attachRequestLogger(req, resZero, { enabled: true });
    resZero.emit('finish');

    expect(log).toHaveBeenLastCalledWith(expect.stringContaining(', 0b)'));
  });
});

