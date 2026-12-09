import type { NextFunction, Request, Response } from 'express';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import type { Config } from './config';
import type { Me } from './domain/types';

declare module 'express-serve-static-core' {
  interface Request {
    user?: Me;
  }
}

type Verify = (token: string) => Promise<JWTPayload>;

export function createVerifier(config: Config): Verify {
  const jwks = createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${config.tenantId}/discovery/v2.0/keys`));
  return async (token) =>
    (
      await jwtVerify(token, jwks, {
        issuer: `https://login.microsoftonline.com/${config.tenantId}/v2.0`,
        audience: [config.apiClientId, `api://${config.apiClientId}`],
      })
    ).payload;
}

/** Instructors sign in with Entra ID; only tokens carrying the Lab.Instructor app role get in. */
export function requireInstructor(config: Config, verify?: Verify) {
  if (config.authMode === 'dev') {
    return (req: Request, _res: Response, next: NextFunction) => {
      req.user = { name: 'Local developer', upn: 'developer@localhost', oid: 'dev', roles: [config.instructorRole] };
      next();
    };
  }
  const check = verify ?? createVerifier(config);
  return async (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization ?? '';
    if (!header.startsWith('Bearer ')) return res.status(401).json({ error: 'Sign in required' });
    let payload: JWTPayload;
    try {
      payload = await check(header.slice(7));
    } catch {
      return res.status(401).json({ error: 'Your sign-in has expired or is invalid. Sign in again.' });
    }
    const roles = Array.isArray(payload.roles) ? (payload.roles as string[]) : [];
    if (!roles.includes(config.instructorRole)) return res.status(403).json({ error: `You need the ${config.instructorRole} role to use the backoffice.` });
    req.user = {
      name: String(payload.name ?? payload.preferred_username ?? 'Instructor'),
      upn: String(payload.preferred_username ?? payload.upn ?? ''),
      oid: String(payload.oid ?? payload.sub ?? ''),
      roles,
    };
    next();
  };
}

export function actorOf(req: Request): string {
  return req.user?.upn || req.user?.name || 'unknown';
}
