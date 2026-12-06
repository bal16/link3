import { createHash, randomBytes } from 'node:crypto';
import { NotFoundError } from 'elysia';
import * as OTPAuth from 'otpauth';
import { prisma } from '@/repository';
import type {
  CreateTokenRequest,
  CreateTokenResponse,
  RevokeAllTokensResponse,
  TokenListItem,
} from '@/model';

export const TOKEN_PREFIX = 'l3_';
export const DEFAULT_TTL_SECONDS = 86400; // 24 hours
const PRUNE_AFTER_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const RATE_LIMIT_MAX_ATTEMPTS = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const AUTH_STATE_ID = 'singleton';

export class TotpNotConfiguredError extends Error {
  constructor(message = 'TOTP authentication is not configured') {
    super(message);
    this.name = 'TotpNotConfiguredError';
  }
}

export class InvalidTotpError extends Error {
  constructor(message = 'Invalid or expired TOTP code') {
    super(message);
    this.name = 'InvalidTotpError';
  }
}

export interface AccessTokenRecord {
  id: string;
  tokenHash: string;
  tokenPreview: string;
  label: string | null;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface CreateAccessTokenInput {
  tokenHash: string;
  tokenPreview: string;
  label: string | null;
  expiresAt: Date | null;
}

export interface AuthTransaction {
  getLastUsedCounter(): Promise<number | null>;
  setLastUsedCounter(counter: number): Promise<void>;
  createAccessToken(data: CreateAccessTokenInput): Promise<AccessTokenRecord>;
  pruneOldTokens(cutoff: Date): Promise<number>;
  revokeAllActiveTokens(now: Date): Promise<number>;
}

export interface AuthStore {
  transaction<T>(fn: (tx: AuthTransaction) => Promise<T>): Promise<T>;
  findTokenByHash(tokenHash: string): Promise<AccessTokenRecord | null>;
  updateLastUsedAt(id: string, now: Date): Promise<void>;
  listActiveTokens(now: Date): Promise<AccessTokenRecord[]>;
  revokeTokenById(id: string, now: Date): Promise<boolean>;
}

export class PrismaAuthStore implements AuthStore {
  async transaction<T>(fn: (tx: AuthTransaction) => Promise<T>): Promise<T> {
    return prisma.$transaction(async (tx) => {
      const authTx: AuthTransaction = {
        async getLastUsedCounter() {
          const state = await tx.authState.findUnique({
            where: { id: AUTH_STATE_ID },
          });
          return state?.lastUsedCounter ?? null;
        },
        async setLastUsedCounter(counter: number) {
          await tx.authState.upsert({
            where: { id: AUTH_STATE_ID },
            create: { id: AUTH_STATE_ID, lastUsedCounter: counter },
            update: { lastUsedCounter: counter },
          });
        },
        async createAccessToken(data: CreateAccessTokenInput) {
          return tx.accessToken.create({ data });
        },
        async pruneOldTokens(cutoff: Date) {
          const result = await tx.accessToken.deleteMany({
            where: {
              OR: [{ revokedAt: { lt: cutoff } }, { expiresAt: { lt: cutoff } }],
            },
          });
          return result.count;
        },
        async revokeAllActiveTokens(now: Date) {
          const result = await tx.accessToken.updateMany({
            where: { revokedAt: null },
            data: { revokedAt: now },
          });
          return result.count;
        },
      };
      return fn(authTx);
    });
  }

  async findTokenByHash(tokenHash: string): Promise<AccessTokenRecord | null> {
    return prisma.accessToken.findUnique({
      where: { tokenHash },
    });
  }

  async updateLastUsedAt(id: string, now: Date): Promise<void> {
    await prisma.accessToken.update({
      where: { id },
      data: { lastUsedAt: now },
    });
  }

  async listActiveTokens(now: Date): Promise<AccessTokenRecord[]> {
    return prisma.accessToken.findMany({
      where: {
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revokeTokenById(id: string, now: Date): Promise<boolean> {
    const result = await prisma.accessToken.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: now },
    });
    return result.count > 0;
  }
}

export class TotpRateLimiter {
  private readonly attempts = new Map<string, number[]>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly now: () => number;

  constructor(options?: { maxAttempts?: number; windowMs?: number; now?: () => number }) {
    this.maxAttempts = options?.maxAttempts ?? RATE_LIMIT_MAX_ATTEMPTS;
    this.windowMs = options?.windowMs ?? RATE_LIMIT_WINDOW_MS;
    this.now = options?.now ?? (() => Date.now());
  }

  check(ip: string): { allowed: boolean; retryAfterSeconds?: number } {
    const now = this.now();
    const recent = this.getRecentAttempts(ip, now);
    if (recent.length >= this.maxAttempts) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { allowed: false, retryAfterSeconds };
    }
    return { allowed: true };
  }

  recordFailure(ip: string): void {
    const now = this.now();
    const recent = this.getRecentAttempts(ip, now);
    recent.push(now);
    this.attempts.set(ip, recent);
  }

  reset(ip: string): void {
    this.attempts.delete(ip);
  }

  private getRecentAttempts(ip: string, now: number): number[] {
    const entries = this.attempts.get(ip);
    if (!entries) return [];
    const cutoff = now - this.windowMs;
    const recent = entries.filter((ts) => ts > cutoff);
    if (recent.length === 0) {
      this.attempts.delete(ip);
    } else if (recent.length !== entries.length) {
      this.attempts.set(ip, recent);
    }
    return recent;
  }
}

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

export interface AuthServiceOptions {
  store: AuthStore;
  getTotpSecret: () => string | undefined;
  now?: () => number;
  rateLimiter?: TotpRateLimiter;
}

export class AuthService {
  private readonly store: AuthStore;
  private readonly getTotpSecret: () => string | undefined;
  private readonly now: () => number;
  readonly rateLimiter: TotpRateLimiter;

  constructor(options: AuthServiceOptions) {
    this.store = options.store;
    this.getTotpSecret = options.getTotpSecret;
    this.now = options.now ?? (() => Date.now());
    this.rateLimiter = options.rateLimiter ?? new TotpRateLimiter({ now: this.now });
  }

  private createTotp(): OTPAuth.TOTP {
    const rawSecret = this.getTotpSecret()?.trim();
    if (!rawSecret) {
      throw new TotpNotConfiguredError();
    }
    let secret: OTPAuth.Secret;
    try {
      secret = OTPAuth.Secret.fromBase32(rawSecret);
    } catch {
      throw new TotpNotConfiguredError('Invalid TOTP_SECRET configuration');
    }
    return new OTPAuth.TOTP({
      issuer: 'Link3',
      label: 'admin',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret,
    });
  }

  private async verifyAndConsumeTotp(
    tx: AuthTransaction,
    code: string,
    timestamp: number,
  ): Promise<void> {
    const totp = this.createTotp();
    const lastUsedCounter = await tx.getLastUsedCounter();
    const delta = totp.validate({
      token: code,
      timestamp,
      window: 1,
      afterCounter: lastUsedCounter,
    });
    if (delta === null) {
      throw new InvalidTotpError();
    }
    const acceptedCounter = totp.counter({ timestamp }) + delta;
    await tx.setLastUsedCounter(acceptedCounter);
  }

  async verifyAccessToken(authorization?: string): Promise<AccessTokenRecord | null> {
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

    const tokenHash = hashAccessToken(rawToken);
    const record = await this.store.findTokenByHash(tokenHash);
    if (!record || record.revokedAt !== null) {
      return null;
    }

    const nowMs = this.now();
    if (record.expiresAt !== null && record.expiresAt.getTime() <= nowMs) {
      return null;
    }

    try {
      await this.store.updateLastUsedAt(record.id, new Date(nowMs));
    } catch {
      // Best-effort update; do not fail authentication
    }

    return record;
  }

  async issueToken(input: CreateTokenRequest): Promise<CreateTokenResponse> {
    const ttlSeconds = input.ttlSeconds === undefined ? DEFAULT_TTL_SECONDS : input.ttlSeconds;
    const nowMs = this.now();
    const pruneCutoff = new Date(nowMs - PRUNE_AFTER_MS);
    const expiresAt = ttlSeconds === null ? null : new Date(nowMs + ttlSeconds * 1000);
    const { rawToken, tokenHash, tokenPreview } = generateOpaqueToken();

    const record = await this.store.transaction(async (tx) => {
      await this.verifyAndConsumeTotp(tx, input.code, nowMs);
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
  }

  async listActiveTokens(currentTokenId: string): Promise<TokenListItem[]> {
    const tokens = await this.store.listActiveTokens(new Date(this.now()));
    return tokens.map((token) => ({
      id: token.id,
      tokenPreview: token.tokenPreview,
      label: token.label,
      isCurrent: token.id === currentTokenId,
      expiresAt: token.expiresAt ? token.expiresAt.toISOString() : null,
      lastUsedAt: token.lastUsedAt ? token.lastUsedAt.toISOString() : null,
      createdAt: token.createdAt.toISOString(),
    }));
  }

  async revokeTokenById(id: string): Promise<void> {
    const revoked = await this.store.revokeTokenById(id, new Date(this.now()));
    if (!revoked) {
      throw new NotFoundError('Token not found');
    }
  }

  async revokeCurrentToken(id: string): Promise<void> {
    await this.store.revokeTokenById(id, new Date(this.now()));
  }

  async revokeAllTokens(code: string): Promise<RevokeAllTokensResponse> {
    const nowMs = this.now();
    const revokedCount = await this.store.transaction(async (tx) => {
      await this.verifyAndConsumeTotp(tx, code, nowMs);
      return tx.revokeAllActiveTokens(new Date(nowMs));
    });
    return { revokedCount };
  }
}

export const authService = new AuthService({
  store: new PrismaAuthStore(),
  getTotpSecret: () => process.env.TOTP_SECRET,
});
