import { createHash, randomBytes } from 'node:crypto';

export const TOKEN_PREFIX = 'l3_';
export const AUTH_COOKIE_NAME = 'link3_token';

export function hashAccessToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function generateOpaqueToken(): {
  rawToken: string;
  tokenHash: string;
  tokenPreview: string;
} {
  const rawToken = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
  return {
    rawToken,
    tokenHash: hashAccessToken(rawToken),
    tokenPreview: `${rawToken.slice(0, 10)}...`,
  };
}

export function extractBearerToken(authorization?: string): string | null {
  if (!authorization) {
    return null;
  }

  const parts = authorization.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || !parts[1]) {
    return null;
  }

  const rawToken = parts[1];
  if (!rawToken.startsWith(TOKEN_PREFIX)) {
    return null;
  }

  return rawToken;
}

export function extractCookieToken(cookieHeader?: string): string | null {
  if (!cookieHeader) {
    return null;
  }

  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name !== AUTH_COOKIE_NAME) continue;
    const value = part.slice(eqIdx + 1).trim();
    if (value.startsWith(TOKEN_PREFIX)) {
      return value;
    }
    return null;
  }

  return null;
}

export function buildAuthCookie(
  rawToken: string,
  options?: { expiresAt?: string | null; secure?: boolean },
): string {
  const secure = options?.secure ?? process.env.NODE_ENV === 'production';
  const parts = [`${AUTH_COOKIE_NAME}=${rawToken}`, 'HttpOnly', 'SameSite=Lax', 'Path=/'];
  if (options?.expiresAt) {
    parts.push(`Expires=${new Date(options.expiresAt).toUTCString()}`);
  }
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildClearAuthCookie(options?: { secure?: boolean }): string {
  const secure = options?.secure ?? process.env.NODE_ENV === 'production';
  const parts = [
    `${AUTH_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}
