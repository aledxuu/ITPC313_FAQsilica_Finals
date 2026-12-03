// API gateway: the only service published to the host (port 8080).
// Issues JWTs for synthetic users, verifies tokens, rate-limits, routes to the services,
// and serves Swagger UI for every OpenAPI contract.
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { createProxyMiddleware } = require('http-proxy-middleware');
const swaggerUi = require('swagger-ui-express');
const { signUserToken, verifyJwt, authorize } = require('../shared/auth');
const { requestLog, healthRoutes } = require('../shared/http');
const users = require('./users.json');

const SERVICE = 'api-gateway';
const PORT = Number(process.env.PORT || 8080);
const CONTRACTS_DIR = process.env.CONTRACTS_DIR || path.join(__dirname, '..', 'contracts');
const DEMO_PASSWORD = process.env.DEMO_PASSWORD;
const ROLES = ['officer', 'adviser', 'dean', 'saso', 'finance', 'cashier', 'admin'];

const app = express();
app.set('trust proxy', false);
app.use(helmet({ contentSecurityPolicy: false })); // Swagger UI needs inline scripts
app.use(requestLog(SERVICE));
healthRoutes(app, { service: SERVICE });

// Contracts and Swagger UI (public, read-only)
app.use('/contracts', express.static(CONTRACTS_DIR));
app.use(
  '/docs',
  swaggerUi.serve,
  swaggerUi.setup(null, {
    explorer: true,
    swaggerOptions: {
      urls: [
        { url: '/contracts/openapi/gateway.yaml', name: 'Gateway (auth, admin)' },
        { url: '/contracts/openapi/aaws.yaml', name: 'AAWS' },
        { url: '/contracts/openapi/fbs.yaml', name: 'FBS' },
        { url: '/contracts/openapi/sors.yaml', name: 'SORS' },
        { url: '/contracts/openapi/sis.yaml', name: 'SIS (internal)' },
      ],
    },
  })
);

// Limit 1: per client IP, before authentication (blunts floods and token guessing)
app.use(
  '/api',
  rateLimit({
    windowMs: 60_000,
    limit: Number(process.env.RATE_LIMIT_IP_PER_MIN || 300),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'rate_limited', message: 'Too many requests from this address. Try again in a minute.' },
  })
);

// S10: token issue for synthetic users. 10 attempts per minute per username and IP (API2).
const tokenLimiter = rateLimit({
  windowMs: 60_000,
  keyGenerator: (req) => `${req.ip}|${String((req.body && req.body.username) || '')}`,
  limit: Number(process.env.RATE_LIMIT_TOKEN_PER_MIN || 10),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'rate_limited', message: 'Too many login attempts. Try again in a minute.' },
});
app.post('/api/v1/auth/token', express.json({ limit: '10kb' }), tokenLimiter, (req, res) => {
  const { username, password } = req.body || {};
  const user = users.find((u) => u.username === username);
  const given = Buffer.from(String(password || ''));
  const expected = Buffer.from(String(DEMO_PASSWORD || ''));
  const passwordOk = DEMO_PASSWORD && given.length === expected.length && crypto.timingSafeEqual(given, expected);
  if (!user || !passwordOk) return res.status(401).json({ error: 'unauthorized', message: 'Wrong username or password' });
  return res.json({ accessToken: signUserToken(user), tokenType: 'Bearer', expiresIn: 900, role: user.role, orgId: user.orgId });
});

// Everything else under /api needs a valid token
app.use('/api', verifyJwt);

// Limit 2: per user, after authentication
app.use(
  '/api',
  rateLimit({
    windowMs: 60_000,
    limit: Number(process.env.RATE_LIMIT_PER_MIN || 100),
    keyGenerator: (req) => req.user.sub,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'rate_limited', message: 'Rate limit of requests per minute exceeded' },
  })
);

// FR-9: administrator views and assigns roles (in memory for the demo)
app.get('/api/v1/admin/users', authorize('admin'), (req, res) => {
  res.json(users.map(({ username, id, role, orgId }) => ({ username, id, role, orgId })));
});
app.put('/api/v1/admin/users/:username/role', authorize('admin'), express.json({ limit: '10kb' }), (req, res) => {
  const user = users.find((u) => u.username === req.params.username);
  if (!user) return res.status(404).json({ error: 'not_found', message: 'No such user' });
  if (!ROLES.includes(req.body && req.body.role)) return res.status(400).json({ error: 'validation_error', message: `role must be one of ${ROLES.join(', ')}` });
  user.role = req.body.role;
  console.log(JSON.stringify({ level: 'info', event: 'role_assigned', by: req.user.sub, user: user.id, role: user.role, at: new Date().toISOString() }));
  return res.json({ username: user.username, id: user.id, role: user.role, orgId: user.orgId });
});

// Routing. The Authorization header is forwarded; each service verifies it again.
const route = (prefix, target) =>
  app.use(
    prefix,
    createProxyMiddleware({
      target,
      changeOrigin: true,
      proxyTimeout: 10_000,
      on: {
        error: (err, req, res) => {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'service_unavailable', message: 'The service is not responding. Try again shortly.' }));
        },
      },
    })
  );
route('/api/v1/aaws', process.env.AAWS_URL || 'http://aaws:3002');
route('/api/v1/fbs', process.env.FBS_URL || 'http://fbs:3003');
route('/api/v1/sors', process.env.SORS_URL || 'http://sors:3001');
// SIS is internal only: not routed.

app.use((req, res) => res.status(404).json({ error: 'not_found', message: 'No such route' }));
app.listen(PORT, () => console.log(JSON.stringify({ level: 'info', event: 'listening', service: SERVICE, port: PORT })));
