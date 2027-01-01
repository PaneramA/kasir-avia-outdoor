import { prisma } from '../data/prisma.js';
import { sendJson } from '../utils/http.js';

async function defaultCheckDatabase() {
  await prisma.$queryRaw`SELECT 1`;
}

function resolvePathname(rawUrl) {
  try {
    return new URL(rawUrl || '/', 'http://localhost').pathname;
  } catch {
    return '';
  }
}

/**
 * Handle GET /health synchronously for the HTTP router while probing database readiness asynchronously.
 */
export function healthRoute(req, res, options = {}) {
  if (req?.method !== 'GET' || resolvePathname(req.url) !== '/health') {
    return false;
  }

  const checkDatabase = typeof options?.checkDatabase === 'function'
    ? options.checkDatabase
    : defaultCheckDatabase;

  void (async () => {
    let databaseOk = false;
    try {
      await checkDatabase();
      databaseOk = true;
    } catch {
      databaseOk = false;
    }

    if (res.writableEnded || res.destroyed) {
      return;
    }

    sendJson(res, databaseOk ? 200 : 503, {
      ok: databaseOk,
      service: 'avia-api',
      database: databaseOk ? 'ok' : 'error',
      timestamp: new Date().toISOString(),
    });
  })();

  return true;
}
