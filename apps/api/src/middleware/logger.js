function resolveResponseBytes(res) {
  const rawBytes = res.__aviaResponseBytes ?? res.getHeader?.('content-length');
  const candidate = Array.isArray(rawBytes) ? rawBytes[0] : rawBytes;
  const parsed = Number(candidate);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function attachRequestLogger(req, res, { enabled }) {
  const startedAt = Date.now();
  res.__aviaRequestStartedAt = startedAt;

  if (!enabled) {
    return;
  }

  const { method, url } = req;
  let pathname = '/';
  try {
    pathname = new URL(url || '/', 'http://localhost').pathname;
  } catch {
    pathname = '/invalid-url';
  }

  let logged = false;

  res.on('finish', () => {
    if (logged) {
      return;
    }
    logged = true;

    const durationMs = Math.max(0, Date.now() - startedAt);
    const status = res.statusCode;
    const responseBytes = resolveResponseBytes(res);
    const rawUncompressed = Number(res.__aviaResponseUncompressedBytes);
    const rawResponseBytes = Number.isFinite(rawUncompressed) && rawUncompressed >= 0
      ? rawUncompressed
      : responseBytes;
    const sizeSummary = rawResponseBytes > responseBytes
      ? `${responseBytes}b gzip (raw ${rawResponseBytes}b)`
      : `${responseBytes}b`;
    console.log(`[api] ${method} ${pathname} -> ${status} (${durationMs}ms, ${sizeSummary})`);
  });

  res.on('close', () => {
    if (logged || res.writableEnded) {
      return;
    }
    logged = true;

    const durationMs = Math.max(0, Date.now() - startedAt);
    console.log(`[api] ${method} ${pathname} -> ABORTED (${durationMs}ms)`);
  });
}
