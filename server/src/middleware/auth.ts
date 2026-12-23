import type { Role } from '../lib/dbTypes.ts';
import type { NextFunction, Request, Response } from '../lib/web.ts';
import { getCookie } from '../lib/cookies.ts';
import { SESSION_COOKIE_NAME, getUserForSessionToken } from '../lib/session.ts';

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = getCookie(req, SESSION_COOKIE_NAME);
  if (!token) {
    res.status(401).json({ error: 'ログインの有効期限が切れています。もう一度ログインしてください。' });
    return;
  }

  const user = await getUserForSessionToken(token);
  if (!user) {
    res.status(401).json({ error: 'ログインの有効期限が切れています。もう一度ログインしてください。' });
    return;
  }

  req.user = user;
  next();
}

export function requireRole(role: Role) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.user?.role !== role) {
      res.status(403).json({ error: 'この操作を行う権限がありません。' });
      return;
    }
    next();
  };
}
