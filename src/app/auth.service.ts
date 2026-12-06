import { NotFoundError } from 'elysia';
import {
  type AccessTokenRecord,
  type AuthStore,
  type AuthTransaction,
  createPrismaAuthStore,
} from '@/auth.repository';
import type {
  CreateTokenRequest,
  CreateTokenResponse,
  RevokeAllTokensResponse,
  TokenListItem,
} from '@/model';
import { type RateLimiter, createRateLimiter } from '../lib/rate-limiter';
import {
  extractBearerToken,
  extractCookieToken,
  generateOpaqueToken,
  hashAccessToken,
} from '../lib/token';
import { verifyTotpCode } from '../lib/totp';

export const DEFAULT_TTL_SECONDS = 86400; // 24 hours
const PRUNE_AFTER_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface AuthServiceOptions {
  store: AuthStore;
  getTotpSecret: () => string | undefined;
  now?: () => number;
  rateLimiter?: RateLimiter;
}

export function createAuthService(options: AuthServiceOptions) {
  const { store, getTotpSecret } = options;
  const now = options.now ?? (() => Date.now());
  const rateLimiter = options.rateLimiter ?? createRateLimiter({ now });

  async function verifyAndConsumeTotp(
    tx: AuthTransaction,
    code: string,
    timestamp: number,
  ): Promise<void> {
    const lastUsedCounter = await tx.getLastUsedCounter();
    const acceptedCounter = verifyTotpCode({
      secret: getTotpSecret(),
      code,
      timestamp,
      lastUsedCounter,
    });
    await tx.setLastUsedCounter(acceptedCounter);
  }

  return {
    rateLimiter,

    async verifyAccessToken(
      authorization?: string,
      cookieHeader?: string,
    ): Promise<AccessTokenRecord | null> {
      const rawToken = extractBearerToken(authorization) ?? extractCookieToken(cookieHeader);
      if (!rawToken) return null;

      const record = await store.findTokenByHash(hashAccessToken(rawToken));
      if (!record || record.revokedAt !== null) return null;

      const nowMs = now();
      if (record.expiresAt !== null && record.expiresAt.getTime() <= nowMs) return null;

      try {
        await store.updateLastUsedAt(record.id, new Date(nowMs));
      } catch {
        // Best-effort update; do not fail authentication
      }

      return record;
    },

    async issueToken(input: CreateTokenRequest): Promise<CreateTokenResponse> {
      const ttlSeconds = input.ttlSeconds === undefined ? DEFAULT_TTL_SECONDS : input.ttlSeconds;
      const nowMs = now();
      const pruneCutoff = new Date(nowMs - PRUNE_AFTER_MS);
      const expiresAt = ttlSeconds === null ? null : new Date(nowMs + ttlSeconds * 1000);
      const { rawToken, tokenHash, tokenPreview } = generateOpaqueToken();

      const record = await store.transaction(async (tx) => {
        await verifyAndConsumeTotp(tx, input.code, nowMs);
        await tx.pruneOldTokens(pruneCutoff);
        return tx.createAccessToken({
          tokenHash,
          tokenPreview,
          label: input.label ?? null,
          expiresAt,
        });
      });

      return {
        id: record.id,
        accessToken: rawToken,
        tokenPreview: record.tokenPreview,
        label: record.label,
        expiresAt: record.expiresAt ? record.expiresAt.toISOString() : null,
        createdAt: record.createdAt.toISOString(),
      };
    },

    async listActiveTokens(currentTokenId: string): Promise<TokenListItem[]> {
      const tokens = await store.listActiveTokens(new Date(now()));
      return tokens.map((token) => ({
        id: token.id,
        tokenPreview: token.tokenPreview,
        label: token.label,
        isCurrent: token.id === currentTokenId,
        expiresAt: token.expiresAt ? token.expiresAt.toISOString() : null,
        lastUsedAt: token.lastUsedAt ? token.lastUsedAt.toISOString() : null,
        createdAt: token.createdAt.toISOString(),
      }));
    },

    async revokeTokenById(id: string): Promise<void> {
      const revoked = await store.revokeTokenById(id, new Date(now()));
      if (!revoked) {
        throw new NotFoundError('Token not found');
      }
    },

    async revokeCurrentToken(id: string): Promise<void> {
      await store.revokeTokenById(id, new Date(now()));
    },

    async revokeAllTokens(code: string): Promise<RevokeAllTokensResponse> {
      const nowMs = now();
      const revokedCount = await store.transaction(async (tx) => {
        await verifyAndConsumeTotp(tx, code, nowMs);
        return tx.revokeAllActiveTokens(new Date(nowMs));
      });
      return { revokedCount };
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;

export const authService = createAuthService({
  store: createPrismaAuthStore(),
  getTotpSecret: () => process.env.TOTP_SECRET,
});
