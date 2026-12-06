import { beforeEach, describe, expect, it } from 'bun:test';
import * as OTPAuth from 'otpauth';
import { createAuthController } from '@/auth.controller';
import {
  type AccessTokenRecord,
  type AuthStore,
  type AuthTransaction,
  type CreateAccessTokenInput,
} from '@/auth.repository';
import { type AuthService, DEFAULT_TTL_SECONDS, createAuthService } from '@/auth.service';
import { AUTH_COOKIE_NAME, TOKEN_PREFIX, hashAccessToken } from '../src/lib/token';

const TEST_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
const BASE_TIME_MS = 1_700_000_010_000; // aligned inside a 30s TOTP window

function generateTotpCode(timestampMs: number, secret = TEST_TOTP_SECRET): string {
  const totp = new OTPAuth.TOTP({
    issuer: 'Link3',
    label: 'admin',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secret),
  });
  return totp.generate({ timestamp: timestampMs });
}

class InMemoryAuthStore implements AuthStore {
  tokens = new Map<string, AccessTokenRecord>();
  lastUsedCounter: number | null = null;
  findTokenByHashCalls = 0;
  private idSeq = 0;
  private readonly now: () => number;

  constructor(now: () => number) {
    this.now = now;
  }

  async transaction<T>(fn: (tx: AuthTransaction) => Promise<T>): Promise<T> {
    const tokensSnapshot = new Map(
      Array.from(this.tokens.entries(), ([id, record]) => [id, { ...record }]),
    );
    const counterSnapshot = this.lastUsedCounter;
    const seqSnapshot = this.idSeq;

    const tx: AuthTransaction = {
      getLastUsedCounter: async () => this.lastUsedCounter,
      setLastUsedCounter: async (counter: number) => {
        this.lastUsedCounter = counter;
      },
      createAccessToken: async (data: CreateAccessTokenInput) => {
        this.idSeq += 1;
        const record: AccessTokenRecord = {
          id: `tok_${this.idSeq}`,
          tokenHash: data.tokenHash,
          tokenPreview: data.tokenPreview,
          label: data.label,
          expiresAt: data.expiresAt,
          lastUsedAt: null,
          revokedAt: null,
          createdAt: new Date(this.now()),
        };
        this.tokens.set(record.id, record);
        return { ...record };
      },
      pruneOldTokens: async (cutoff: Date) => {
        let count = 0;
        for (const [id, record] of this.tokens.entries()) {
          const revokedOld = record.revokedAt !== null && record.revokedAt < cutoff;
          const expiredOld = record.expiresAt !== null && record.expiresAt < cutoff;
          if (revokedOld || expiredOld) {
            this.tokens.delete(id);
            count += 1;
          }
        }
        return count;
      },
      revokeAllActiveTokens: async (now: Date) => {
        let count = 0;
        for (const record of this.tokens.values()) {
          if (record.revokedAt === null) {
            record.revokedAt = now;
            count += 1;
          }
        }
        return count;
      },
    };

    try {
      return await fn(tx);
    } catch (error) {
      this.tokens = tokensSnapshot;
      this.lastUsedCounter = counterSnapshot;
      this.idSeq = seqSnapshot;
      throw error;
    }
  }

  async findTokenByHash(tokenHash: string): Promise<AccessTokenRecord | null> {
    this.findTokenByHashCalls += 1;
    for (const record of this.tokens.values()) {
      if (record.tokenHash === tokenHash) {
        return { ...record };
      }
    }
    return null;
  }

  async updateLastUsedAt(id: string, now: Date): Promise<void> {
    const record = this.tokens.get(id);
    if (record) {
      record.lastUsedAt = now;
    }
  }

  async listActiveTokens(now: Date): Promise<AccessTokenRecord[]> {
    return Array.from(this.tokens.values())
      .filter(
        (record) =>
          record.revokedAt === null &&
          (record.expiresAt === null || record.expiresAt.getTime() > now.getTime()),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((record) => ({ ...record }));
  }

  async revokeTokenById(id: string, now: Date): Promise<boolean> {
    const record = this.tokens.get(id);
    if (!record || record.revokedAt !== null) {
      return false;
    }
    record.revokedAt = now;
    return true;
  }
}

interface TestHarness {
  nowMs: number;
  advanceMs: (ms: number) => void;
  setSecret: (secret: string | undefined) => void;
  store: InMemoryAuthStore;
  service: AuthService;
  app: ReturnType<typeof createAuthController>;
  request: (path: string, init?: RequestInit) => Promise<Response>;
  issueToken: (options?: { label?: string; ttlSeconds?: number | null; ip?: string }) => Promise<{
    id: string;
    accessToken: string;
    tokenPreview: string;
    label: string | null;
    expiresAt: string | null;
    createdAt: string;
  }>;
}

function createHarness(initialSecret: string | undefined = TEST_TOTP_SECRET): TestHarness {
  let currentNowMs = BASE_TIME_MS;
  let secret: string | undefined = initialSecret;
  const store = new InMemoryAuthStore(() => currentNowMs);
  const service = createAuthService({
    store,
    getTotpSecret: () => secret,
    now: () => currentNowMs,
  });
  const app = createAuthController(service);

  const request = (path: string, init?: RequestInit) =>
    app.handle(new Request(`http://localhost${path}`, init));

  const issueToken: TestHarness['issueToken'] = async (options) => {
    const code = generateTotpCode(currentNowMs);
    const body: Record<string, unknown> = { code };
    if (options?.label !== undefined) body.label = options.label;
    if (options?.ttlSeconds !== undefined) body.ttlSeconds = options.ttlSeconds;

    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (options?.ip) headers['x-forwarded-for'] = options.ip;

    const res = await request('/auth/token', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      errors: boolean;
      data: {
        id: string;
        accessToken: string;
        tokenPreview: string;
        label: string | null;
        expiresAt: string | null;
        createdAt: string;
      };
    };
    expect(json.errors).toBe(false);
    return json.data;
  };

  return {
    get nowMs() {
      return currentNowMs;
    },
    advanceMs(ms: number) {
      currentNowMs += ms;
    },
    setSecret(nextSecret: string | undefined) {
      secret = nextSecret;
    },
    store,
    service,
    app,
    request,
    issueToken,
  };
}

describe('Auth (TOTP + revocable opaque access tokens)', () => {
  let h: TestHarness;

  beforeEach(() => {
    h = createHarness();
  });

  describe('POST /auth/token (TOTP issuance)', () => {
    it('issues an l3_ token, stores only SHA-256 hash, and formats tokenPreview', async () => {
      const code = generateTotpCode(h.nowMs);
      const res = await h.request('/auth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, label: 'CLI laptop' }),
      });

      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        message: string;
        errors: boolean;
        data: {
          id: string;
          accessToken: string;
          tokenPreview: string;
          label: string | null;
          expiresAt: string | null;
          createdAt: string;
        };
      };

      expect(json.errors).toBe(false);
      expect(json.data.accessToken.startsWith(TOKEN_PREFIX)).toBe(true);
      expect(json.data.tokenPreview).toBe(`${json.data.accessToken.slice(0, 10)}...`);
      expect(json.data.label).toBe('CLI laptop');

      const stored = h.store.tokens.get(json.data.id);
      expect(stored).toBeDefined();
      expect(stored?.tokenHash).toBe(hashAccessToken(json.data.accessToken));
      expect(stored?.tokenHash).not.toBe(json.data.accessToken);
      expect(JSON.stringify(stored)).not.toContain(json.data.accessToken);
      expect(stored?.tokenPreview).toBe(json.data.tokenPreview);
    });

    it('defaults TTL to 24 hours, supports null (non-expiring), and respects custom ttlSeconds', async () => {
      // Default TTL (24h)
      const defaultToken = await h.issueToken();
      expect(defaultToken.expiresAt).toBe(
        new Date(h.nowMs + DEFAULT_TTL_SECONDS * 1000).toISOString(),
      );

      // Non-expiring (ttlSeconds: null)
      h.advanceMs(30_000);
      const permanentToken = await h.issueToken({ ttlSeconds: null });
      expect(permanentToken.expiresAt).toBeNull();
      expect(h.store.tokens.get(permanentToken.id)?.expiresAt).toBeNull();

      // Custom ttlSeconds
      h.advanceMs(30_000);
      const customToken = await h.issueToken({ ttlSeconds: 3600 });
      expect(customToken.expiresAt).toBe(new Date(h.nowMs + 3600 * 1000).toISOString());
    });

    it('returns 401 for an invalid TOTP code', async () => {
      const validCode = generateTotpCode(h.nowMs);
      const invalidCode = validCode === '000000' ? '999999' : '000000';

      const res = await h.request('/auth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: invalidCode }),
      });

      expect(res.status).toBe(401);
      const json = (await res.json()) as { errors: boolean; message: string };
      expect(json.errors).toBe(true);
      expect(h.store.tokens.size).toBe(0);
    });

    it('returns 503 when TOTP_SECRET is missing', async () => {
      h.setSecret(undefined);
      const res = await h.request('/auth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: '123456' }),
      });

      expect(res.status).toBe(503);
      const json = (await res.json()) as { errors: boolean; message: string };
      expect(json.errors).toBe(true);
    });
  });

  describe('Anti-replay', () => {
    it('rejects reusing the same valid TOTP code in the same 30s step and succeeds in the next window', async () => {
      const code1 = generateTotpCode(h.nowMs);

      const first = await h.request('/auth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: code1 }),
      });
      expect(first.status).toBe(200);

      // Replay exact same code in the same 30s time-step
      const replay = await h.request('/auth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: code1 }),
      });
      expect(replay.status).toBe(401);

      // Advance clock by 30s to next window and use new code
      h.advanceMs(30_000);
      const code2 = generateTotpCode(h.nowMs);
      const nextWindow = await h.request('/auth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: code2 }),
      });
      expect(nextWindow.status).toBe(200);
    });
  });

  describe('Rate limiting', () => {
    it('returns 429 with Retry-After after 5 consecutive failures from the same IP while leaving other IPs unaffected', async () => {
      const validCode = generateTotpCode(h.nowMs);
      const wrongCode = validCode === '111111' ? '222222' : '111111';

      for (let i = 0; i < 5; i += 1) {
        const res = await h.request('/auth/token', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': '203.0.113.10',
          },
          body: JSON.stringify({ code: wrongCode }),
        });
        expect(res.status).toBe(401);
      }

      // 6th attempt from same IP -> 429 with Retry-After header
      const blocked = await h.request('/auth/token', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '203.0.113.10',
        },
        body: JSON.stringify({ code: validCode }),
      });
      expect(blocked.status).toBe(429);
      const retryAfter = blocked.headers.get('retry-after');
      expect(retryAfter).not.toBeNull();
      expect(Number(retryAfter)).toBeGreaterThan(0);

      // Another IP is unaffected
      const otherIp = await h.request('/auth/token', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.20',
        },
        body: JSON.stringify({ code: validCode }),
      });
      expect(otherIp.status).toBe(200);
    });

    it('resets the IP failure counter after a successful TOTP attempt', async () => {
      const ip = '203.0.113.50';
      const validCode = generateTotpCode(h.nowMs);
      const wrongCode = validCode === '111111' ? '222222' : '111111';

      // 4 consecutive failures (just under the limit of 5)
      for (let i = 0; i < 4; i += 1) {
        const res = await h.request('/auth/token', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': ip,
          },
          body: JSON.stringify({ code: wrongCode }),
        });
        expect(res.status).toBe(401);
      }

      // Successful attempt resets failure counter
      const success = await h.request('/auth/token', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': ip,
        },
        body: JSON.stringify({ code: validCode }),
      });
      expect(success.status).toBe(200);

      // 5 more failures are allowed before the 6th is rate-limited
      for (let i = 0; i < 5; i += 1) {
        const res = await h.request('/auth/token', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': ip,
          },
          body: JSON.stringify({ code: wrongCode }),
        });
        expect(res.status).toBe(401);
      }

      const rateLimited = await h.request('/auth/token', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': ip,
        },
        body: JSON.stringify({ code: wrongCode }),
      });
      expect(rateLimited.status).toBe(429);
      expect(rateLimited.headers.get('retry-after')).not.toBeNull();
    });
  });

  describe('Opaque Bearer verification', () => {
    it('rejects missing header, non-Bearer scheme, and non-l3_ prefix without querying the store', async () => {
      // Service-level checks
      expect(await h.service.verifyAccessToken(undefined)).toBeNull();
      expect(await h.service.verifyAccessToken('Basic dXNlcjpwYXNz')).toBeNull();
      expect(await h.service.verifyAccessToken('Bearer not_an_l3_token')).toBeNull();
      expect(h.store.findTokenByHashCalls).toBe(0);

      // HTTP-level checks
      const missingRes = await h.request('/auth/tokens');
      expect(missingRes.status).toBe(401);

      const basicRes = await h.request('/auth/tokens', {
        headers: { authorization: 'Basic dXNlcjpwYXNz' },
      });
      expect(basicRes.status).toBe(401);

      const wrongPrefixRes = await h.request('/auth/tokens', {
        headers: { authorization: 'Bearer abc_123456' },
      });
      expect(wrongPrefixRes.status).toBe(401);

      expect(h.store.findTokenByHashCalls).toBe(0);
    });

    it('accepts a valid token and updates lastUsedAt', async () => {
      const issued = await h.issueToken({ label: 'Active' });
      expect(h.store.tokens.get(issued.id)?.lastUsedAt).toBeNull();

      h.advanceMs(5_000);
      const expectedLastUsedAt = new Date(h.nowMs);

      const verified = await h.service.verifyAccessToken(`Bearer ${issued.accessToken}`);
      expect(verified).not.toBeNull();
      expect(verified?.id).toBe(issued.id);
      expect(h.store.tokens.get(issued.id)?.lastUsedAt).toEqual(expectedLastUsedAt);
    });

    it('rejects an expired token with 401', async () => {
      const issued = await h.issueToken({ ttlSeconds: 60 });

      // Advance past expiration
      h.advanceMs(60_000);

      expect(await h.service.verifyAccessToken(`Bearer ${issued.accessToken}`)).toBeNull();

      const res = await h.request('/auth/tokens', {
        headers: { authorization: `Bearer ${issued.accessToken}` },
      });
      expect(res.status).toBe(401);
    });

    it('immediately rejects a revoked token with 401', async () => {
      const issued = await h.issueToken();
      await h.service.revokeTokenById(issued.id);

      expect(await h.service.verifyAccessToken(`Bearer ${issued.accessToken}`)).toBeNull();

      const res = await h.request('/auth/tokens', {
        headers: { authorization: `Bearer ${issued.accessToken}` },
      });
      expect(res.status).toBe(401);
    });
  });

  describe('Token management endpoints', () => {
    it('GET /auth/tokens lists only active tokens with accurate isCurrent and never exposes tokenHash or raw accessToken', async () => {
      const tokenA = await h.issueToken({ label: 'Token A', ttlSeconds: 3600 });

      h.advanceMs(30_000);
      const tokenB = await h.issueToken({ label: 'Token B', ttlSeconds: 60 });

      h.advanceMs(30_000);
      const tokenC = await h.issueToken({ label: 'Token C', ttlSeconds: null });

      h.advanceMs(30_000);
      const tokenD = await h.issueToken({ label: 'Token D', ttlSeconds: 3600 });
      await h.service.revokeTokenById(tokenD.id);

      // Advance so tokenB is expired (created at +30s with 60s TTL -> expires at +90s; currently at +90s)
      const res = await h.request('/auth/tokens', {
        headers: { authorization: `Bearer ${tokenC.accessToken}` },
      });
      expect(res.status).toBe(200);

      const rawText = await res.text();
      expect(rawText).not.toContain(tokenA.accessToken);
      expect(rawText).not.toContain(tokenC.accessToken);
      expect(rawText).not.toContain('tokenHash');
      expect(rawText).not.toContain(hashAccessToken(tokenA.accessToken));
      expect(rawText).not.toContain(hashAccessToken(tokenC.accessToken));

      const json = JSON.parse(rawText) as {
        errors: boolean;
        data: Array<{
          id: string;
          tokenPreview: string;
          label: string | null;
          isCurrent: boolean;
          expiresAt: string | null;
          lastUsedAt: string | null;
          createdAt: string;
        }>;
      };

      expect(json.errors).toBe(false);
      expect(json.data.map((item) => item.id)).toEqual([tokenC.id, tokenA.id]);

      const itemC = json.data.find((item) => item.id === tokenC.id);
      const itemA = json.data.find((item) => item.id === tokenA.id);
      expect(itemC?.isCurrent).toBe(true);
      expect(itemA?.isCurrent).toBe(false);
      expect(json.data.some((item) => item.id === tokenB.id)).toBe(false);
      expect(json.data.some((item) => item.id === tokenD.id)).toBe(false);
    });

    it('DELETE /auth/tokens/:id revokes a specific token and returns 404 for nonexistent or already-revoked IDs', async () => {
      const adminToken = await h.issueToken({ label: 'Admin' });
      h.advanceMs(30_000);
      const targetToken = await h.issueToken({ label: 'Target' });

      const delRes = await h.request(`/auth/tokens/${targetToken.id}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${adminToken.accessToken}` },
      });
      expect(delRes.status).toBe(200);

      // Subsequent request with revoked target token returns 401
      const targetUse = await h.request('/auth/tokens', {
        headers: { authorization: `Bearer ${targetToken.accessToken}` },
      });
      expect(targetUse.status).toBe(401);

      // Deleting the already-revoked token returns 404
      const delAgain = await h.request(`/auth/tokens/${targetToken.id}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${adminToken.accessToken}` },
      });
      expect(delAgain.status).toBe(404);

      // Deleting a nonexistent ID returns 404
      const delMissing = await h.request('/auth/tokens/does-not-exist', {
        method: 'DELETE',
        headers: { authorization: `Bearer ${adminToken.accessToken}` },
      });
      expect(delMissing.status).toBe(404);
    });

    it('POST /auth/logout revokes the currently used token without needing an ID', async () => {
      const token1 = await h.issueToken({ label: 'Session 1' });
      h.advanceMs(30_000);
      const token2 = await h.issueToken({ label: 'Session 2' });

      const logoutRes = await h.request('/auth/logout', {
        method: 'POST',
        headers: { authorization: `Bearer ${token1.accessToken}` },
      });
      expect(logoutRes.status).toBe(200);

      // token1 is now rejected
      const useToken1 = await h.request('/auth/tokens', {
        headers: { authorization: `Bearer ${token1.accessToken}` },
      });
      expect(useToken1.status).toBe(401);

      // token2 remains active
      const useToken2 = await h.request('/auth/tokens', {
        headers: { authorization: `Bearer ${token2.accessToken}` },
      });
      expect(useToken2.status).toBe(200);
    });

    it('POST /auth/tokens/revoke-all revokes all active tokens, returns accurate revokedCount, and consumes the TOTP counter', async () => {
      const token1 = await h.issueToken({ label: 'One' });
      h.advanceMs(30_000);
      const token2 = await h.issueToken({ label: 'Two' });
      h.advanceMs(30_000);
      const token3 = await h.issueToken({ label: 'Three' });
      // Pre-revoke token3 so only 2 active tokens remain
      await h.service.revokeTokenById(token3.id);

      h.advanceMs(30_000);
      const revokeCode = generateTotpCode(h.nowMs);
      const revokeRes = await h.request('/auth/tokens/revoke-all', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: revokeCode }),
      });

      expect(revokeRes.status).toBe(200);
      const revokeJson = (await revokeRes.json()) as {
        errors: boolean;
        data: { revokedCount: number };
      };
      expect(revokeJson.errors).toBe(false);
      expect(revokeJson.data.revokedCount).toBe(2);

      // Replaying the same TOTP code is rejected (401)
      const replayRes = await h.request('/auth/tokens/revoke-all', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: revokeCode }),
      });
      expect(replayRes.status).toBe(401);

      // All previously active tokens are now rejected
      const check1 = await h.request('/auth/tokens', {
        headers: { authorization: `Bearer ${token1.accessToken}` },
      });
      expect(check1.status).toBe(401);

      const check2 = await h.request('/auth/tokens', {
        headers: { authorization: `Bearer ${token2.accessToken}` },
      });
      expect(check2.status).toBe(401);
    });
  });

  describe('HttpOnly cookie + Bearer hybrid auth', () => {
    it('POST /auth/token sets HttpOnly Set-Cookie with Expires when TTL is set and omits Expires when ttlSeconds is null', async () => {
      const code1 = generateTotpCode(h.nowMs);
      const resWithTtl = await h.request('/auth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: code1, ttlSeconds: 3600 }),
      });

      expect(resWithTtl.status).toBe(200);
      const json1 = (await resWithTtl.json()) as {
        data: { accessToken: string; expiresAt: string | null };
      };
      const setCookie1 = resWithTtl.headers.get('set-cookie');
      expect(setCookie1).not.toBeNull();
      expect(setCookie1).toContain(`${AUTH_COOKIE_NAME}=${json1.data.accessToken}`);
      expect(setCookie1).toContain('HttpOnly');
      expect(setCookie1).toContain('SameSite=Lax');
      expect(setCookie1).toContain('Path=/');
      expect(setCookie1).toContain(`Expires=${new Date(json1.data.expiresAt!).toUTCString()}`);

      h.advanceMs(30_000);
      const code2 = generateTotpCode(h.nowMs);
      const resNoTtl = await h.request('/auth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: code2, ttlSeconds: null }),
      });

      expect(resNoTtl.status).toBe(200);
      const json2 = (await resNoTtl.json()) as {
        data: { accessToken: string; expiresAt: string | null };
      };
      const setCookie2 = resNoTtl.headers.get('set-cookie');
      expect(setCookie2).not.toBeNull();
      expect(setCookie2).toContain(`${AUTH_COOKIE_NAME}=${json2.data.accessToken}`);
      expect(setCookie2).toContain('HttpOnly');
      expect(setCookie2).toContain('SameSite=Lax');
      expect(setCookie2).toContain('Path=/');
      expect(setCookie2).not.toContain('Expires=');
    });

    it('authenticates GET /auth/tokens and POST /auth/logout with Cookie only and clears cookie on logout', async () => {
      const issued = await h.issueToken({ label: 'Cookie session' });

      const listRes = await h.request('/auth/tokens', {
        headers: { cookie: `other=value; ${AUTH_COOKIE_NAME}=${issued.accessToken}` },
      });
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as {
        data: Array<{ id: string; isCurrent: boolean }>;
      };
      expect(listJson.data).toHaveLength(1);
      expect(listJson.data[0]?.id).toBe(issued.id);
      expect(listJson.data[0]?.isCurrent).toBe(true);

      const logoutRes = await h.request('/auth/logout', {
        method: 'POST',
        headers: { cookie: `${AUTH_COOKIE_NAME}=${issued.accessToken}` },
      });
      expect(logoutRes.status).toBe(200);
      const clearCookie = logoutRes.headers.get('set-cookie');
      expect(clearCookie).not.toBeNull();
      expect(clearCookie).toContain(`${AUTH_COOKIE_NAME}=;`);
      expect(clearCookie).toContain('HttpOnly');
      expect(clearCookie).toContain('SameSite=Lax');
      expect(clearCookie).toContain('Path=/');
      expect(clearCookie).toContain('Max-Age=0');
      expect(clearCookie).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT');

      const afterLogout = await h.request('/auth/tokens', {
        headers: { cookie: `${AUTH_COOKIE_NAME}=${issued.accessToken}` },
      });
      expect(afterLogout.status).toBe(401);
    });

    it('POST /auth/tokens/revoke-all clears auth cookie via Set-Cookie with Max-Age=0', async () => {
      await h.issueToken({ label: 'Active' });
      h.advanceMs(30_000);
      const code = generateTotpCode(h.nowMs);

      const revokeRes = await h.request('/auth/tokens/revoke-all', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
      });

      expect(revokeRes.status).toBe(200);
      const clearCookie = revokeRes.headers.get('set-cookie');
      expect(clearCookie).not.toBeNull();
      expect(clearCookie).toContain(`${AUTH_COOKIE_NAME}=;`);
      expect(clearCookie).toContain('Max-Age=0');
      expect(clearCookie).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
    });

    it('fails fast without querying store when cookie lacks l3_ prefix', async () => {
      expect(
        await h.service.verifyAccessToken(undefined, `${AUTH_COOKIE_NAME}=not_prefixed`),
      ).toBeNull();
      expect(await h.service.verifyAccessToken(undefined, 'other_cookie=l3_ignored')).toBeNull();

      const res = await h.request('/auth/tokens', {
        headers: { cookie: `${AUTH_COOKIE_NAME}=invalid_prefix_value` },
      });
      expect(res.status).toBe(401);
      expect(h.store.findTokenByHashCalls).toBe(0);
    });

    it('gives Authorization Bearer precedence over Cookie when both are provided', async () => {
      const bearerToken = await h.issueToken({ label: 'Bearer token' });
      h.advanceMs(30_000);
      const cookieToken = await h.issueToken({ label: 'Cookie token' });

      const res = await h.request('/auth/tokens', {
        headers: {
          authorization: `Bearer ${bearerToken.accessToken}`,
          cookie: `${AUTH_COOKIE_NAME}=${cookieToken.accessToken}`,
        },
      });
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        data: Array<{ id: string; isCurrent: boolean }>;
      };

      const bearerItem = json.data.find((item) => item.id === bearerToken.id);
      const cookieItem = json.data.find((item) => item.id === cookieToken.id);
      expect(bearerItem?.isCurrent).toBe(true);
      expect(cookieItem?.isCurrent).toBe(false);
    });
  });
});
