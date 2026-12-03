// Shared JWT verification and role checks used by the gateway and every service.
// Each service re-verifies the token so a call that bypasses the gateway is still rejected.
const jwt = require('jsonwebtoken');

const SECRET = process.env.JWT_SECRET;
if (!SECRET) {
  throw new Error('JWT_SECRET is not set. Copy .env.example to .env and set a value.');
}
const ISSUER = 'faqsilica-gateway';

function signUserToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role, orgId: user.orgId || null, name: user.displayName },
    SECRET,
    { algorithm: 'HS256', expiresIn: process.env.JWT_TTL || '15m', issuer: ISSUER }
  );
}

// Short-lived token a service uses to call another service (role "service").
function signServiceToken(serviceName) {
  return jwt.sign({ sub: serviceName, role: 'service', orgId: null }, SECRET, {
    algorithm: 'HS256',
    expiresIn: '5m',
    issuer: ISSUER,
  });
}

function verifyJwt(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return deny(req, res, 401, 'Missing bearer token');
  }
  try {
    req.user = jwt.verify(token, SECRET, { algorithms: ['HS256'], issuer: ISSUER });
    return next();
  } catch (err) {
    const reason = err.name === 'TokenExpiredError' ? 'Token expired' : 'Invalid token';
    return deny(req, res, 401, reason);
  }
}

// authorize('saso', 'admin') -> only those roles pass.
function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user) return deny(req, res, 401, 'Not authenticated');
    if (!roles.includes(req.user.role)) {
      return deny(req, res, 403, `Role ${req.user.role} may not perform this action`);
    }
    return next();
  };
}

// Object-level check (OWASP API1): officers and advisers may only touch their own organization.
function sameOrgOrPrivileged(user, orgId) {
  if (['service', 'saso', 'dean', 'finance', 'cashier', 'admin'].includes(user.role)) return true;
  return user.orgId === orgId;
}

function deny(req, res, status, message) {
  // Access decisions are logged without the token or the request body.
  console.log(
    JSON.stringify({
      level: 'warn',
      event: 'access_denied',
      status,
      method: req.method,
      path: req.originalUrl,
      user: req.user ? req.user.sub : null,
      reason: message,
      at: new Date().toISOString(),
    })
  );
  return res.status(status).json({ error: status === 401 ? 'unauthorized' : 'forbidden', message });
}

module.exports = { signUserToken, signServiceToken, verifyJwt, authorize, sameOrgOrPrivileged, deny };
