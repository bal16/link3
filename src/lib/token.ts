import { createHash, randomBytes } from 'node:crypto';

export const TOKEN_PREFIX = 'l3_';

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
