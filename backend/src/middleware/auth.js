import { User } from '../models/User.js';
import { readSessionCookie, verifySessionToken } from '../auth.js';

export async function requireAuth(req, res, next) {
  let claims;
  try {
    const token = readSessionCookie(req);
    claims = token ? verifySessionToken(token) : null;
  } catch (error) {
    if (error.code === 'AUTH_NOT_CONFIGURED') {
      res.status(503).json({ error: { code: error.code, message: error.message } });
      return;
    }
    return next(error);
  }

  if (!claims) {
    res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' } });
    return;
  }

  const user = await User.findById(claims.sub);
  if (!user || !user.isActive) {
    res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' } });
    return;
  }
  req.user = user;
  next();
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Administrator access is required.' } });
    return;
  }
  next();
}
