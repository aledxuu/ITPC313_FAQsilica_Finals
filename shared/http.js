// Small HTTP helpers shared by the services: health endpoints, request log, error handler,
// and a client for service-to-service REST calls with a timeout and one retry.
const { signServiceToken } = require('./auth');
const { log } = require('./messaging');

function healthRoutes(app, { service, pool, bus }) {
  app.get('/health', (req, res) => res.json({ status: 'ok', service }));
  app.get('/ready', async (req, res) => {
    const checks = {};
    if (pool) {
      try {
        await pool.query('SELECT 1');
        checks.database = 'up';
      } catch {
        checks.database = 'down';
      }
    }
    if (bus) checks.broker = bus.connected ? 'up' : 'down';
    const ready = Object.values(checks).every((v) => v === 'up');
    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready', service, checks });
  });
}

// Logs method, path, status and user id only: no bodies, no tokens (RA 10173 minimization).
function requestLog(service) {
  return (req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      if (req.path === '/health' || req.path === '/ready') return;
      log('info', 'http_request', {
        service,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        user: req.user ? req.user.sub : null,
        ms: Date.now() - started,
      });
    });
    next();
  };
}

function errorHandler(service) {
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, next) => {
    if (err.status && err.errors) {
      // express-openapi-validator error: the request did not match the OpenAPI contract
      return res.status(err.status).json({ error: 'validation_error', message: err.message, details: err.errors.map((e) => `${e.path} ${e.message}`) });
    }
    if (err.status && err.status < 500) {
      return res.status(err.status).json({ error: err.code || 'request_error', message: err.message });
    }
    log('error', 'unhandled_error', { service, path: req.originalUrl, error: err.message });
    return res.status(500).json({ error: 'internal_error', message: 'Something went wrong' });
  };
}

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// GET another service with a service token. 2 s timeout, one retry on network error or 5xx.
async function callService(caller, url) {
  const attempt = async () => {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${signServiceToken(caller)}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(Number(process.env.UPSTREAM_TIMEOUT_MS || 2000)),
    });
    if (res.status >= 500) throw new Error(`Upstream ${url} returned ${res.status}`);
    const body = res.status === 204 ? null : await res.json();
    return { status: res.status, body };
  };
  try {
    return await attempt();
  } catch (err) {
    log('warn', 'upstream_retry', { caller, url, error: err.message });
    try {
      return await attempt();
    } catch (err2) {
      throw new HttpError(503, 'upstream_unavailable', `A required system is not responding. Try again in a minute. (${new URL(url).host})`);
    }
  }
}

module.exports = { healthRoutes, requestLog, errorHandler, HttpError, callService };
