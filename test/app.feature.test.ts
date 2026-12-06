import { beforeEach, describe, expect, it } from 'bun:test';
import { type AuthService, createAuthService } from '@/auth.service';
import { createApp } from '@/server';
import { LinkService } from '@/service';
import { BASE_URL } from '../src/const';
import { AUTH_COOKIE_NAME } from '../src/lib/token';
import {
  BASE_TIME_MS,
  InMemoryAuthStore,
  InMemoryLinkStore,
  TEST_TOTP_SECRET,
  generateTotpCode,
} from './helpers';

interface AppHarness {
  nowMs: number;
  advanceMs: (ms: number) => void;
  linkStore: InMemoryLinkStore;
  authStore: InMemoryAuthStore;
  linkService: LinkService;
  authService: AuthService;
  app: ReturnType<typeof createApp>;
  request: (path: string, init?: RequestInit) => Promise<Response>;
  issueToken: (label?: string) => Promise<{ id: string; accessToken: string }>;
}

function createHarness(): AppHarness {
  let currentNowMs = BASE_TIME_MS;
  const linkStore = new InMemoryLinkStore();
  const authStore = new InMemoryAuthStore(() => currentNowMs);
  const linkService = new LinkService(linkStore);
  const authService = createAuthService({
    store: authStore,
    getTotpSecret: () => TEST_TOTP_SECRET,
    now: () => currentNowMs,
  });
  const app = createApp({ linkService, authService });

  const request = (path: string, init?: RequestInit) =>
    app.handle(new Request(`http://localhost${path}`, init));

  const issueToken = async (label?: string) => {
    const code = generateTotpCode(currentNowMs);
    const res = await request('/auth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(label ? { code, label } : { code }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      errors: boolean;
      data: { id: string; accessToken: string };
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
    linkStore,
    authStore,
    linkService,
    authService,
    app,
    request,
    issueToken,
  };
}

describe('Link3 HTTP App (feature)', () => {
  let h: AppHarness;

  beforeEach(() => {
    h = createHarness();
  });

  describe('Root redirect & OpenAPI docs', () => {
    it('GET / redirects (302) to /ui', async () => {
      const res = await h.request('/');
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/ui');
    });

    it('GET /ui and GET /ui/json return 200 with bearerAuth scheme and /auth/* + /links paths', async () => {
      const uiRes = await h.request('/ui');
      expect(uiRes.status).toBe(200);

      const specRes = await h.request('/ui/json');
      expect(specRes.status).toBe(200);

      const spec = (await specRes.json()) as {
        components?: {
          securitySchemes?: Record<
            string,
            { type: string; scheme?: string; in?: string; name?: string }
          >;
        };
        paths?: Record<string, unknown>;
      };

      expect(spec.components?.securitySchemes?.bearerAuth).toMatchObject({
        type: 'http',
        scheme: 'bearer',
      });
      expect(spec.components?.securitySchemes?.cookieAuth).toMatchObject({
        type: 'apiKey',
        in: 'cookie',
        name: AUTH_COOKIE_NAME,
      });
      expect(spec.paths).toBeDefined();
      const paths = Object.keys(spec.paths ?? {});
      expect(paths).toContain('/auth/token');
      expect(paths).toContain('/auth/tokens');
      expect(paths).toContain('/auth/logout');
      expect(paths).toContain('/auth/tokens/revoke-all');
      expect(paths).toContain('/links');
    });
  });

  describe('Full authenticated link lifecycle', () => {
    it('supports token issuance, link creation, listing/search/pagination, redirect, deletion, and 404 after delete', async () => {
      const { accessToken } = await h.issueToken('feature-test');

      // Create primary link
      const createRes = await h.request('/links', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          source: 'https://elysiajs.com/at-glance.html',
          slug: 'elysia',
        }),
      });
      expect(createRes.status).toBe(200);
      const created = (await createRes.json()) as {
        errors: boolean;
        data: { id: string; source: string; slug: string; result: string };
      };
      expect(created.errors).toBe(false);
      expect(created.data.id).toBeTruthy();
      expect(created.data.slug).toBe('elysia');
      expect(created.data.result).toBe(`${BASE_URL}/elysia`);

      // Create a second link to test search and pagination
      const secondRes = await h.request('/links', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          source: 'https://bun.sh/docs',
          slug: 'bun-home',
        }),
      });
      expect(secondRes.status).toBe(200);

      // List all with pagination
      const pageRes = await h.request('/links?page=1&perpage=1');
      expect(pageRes.status).toBe(200);
      const pageJson = (await pageRes.json()) as {
        data: Array<{ id: string; source: string; result: string }>;
        page: { size: number; current: number; total: number; totalPage: number };
      };
      expect(pageJson.data).toHaveLength(1);
      expect(pageJson.page).toEqual({
        size: 1,
        current: 1,
        total: 2,
        totalPage: 2,
      });

      // List with search
      const searchRes = await h.request('/links?search=elysia');
      expect(searchRes.status).toBe(200);
      const searchJson = (await searchRes.json()) as {
        data: Array<{ id: string; source: string; result: string }>;
      };
      expect(searchJson.data).toHaveLength(1);
      expect(searchJson.data[0]?.id).toBe(created.data.id);

      // Redirect via slug
      const redirectRes = await h.request('/elysia');
      expect(redirectRes.status).toBe(302);
      expect(redirectRes.headers.get('location')).toBe('https://elysiajs.com/at-glance.html');

      // Delete link
      const deleteRes = await h.request(`/links/${created.data.id}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(deleteRes.status).toBe(200);
      const deleteJson = (await deleteRes.json()) as { errors: boolean; message: string };
      expect(deleteJson.errors).toBe(false);

      // Subsequent redirect returns 404
      const missingRes = await h.request('/elysia');
      expect(missingRes.status).toBe(404);
    });
  });

  describe('Auth enforcement & validation on /links', () => {
    it('rejects POST /links and DELETE /links/:id with 401 when token is missing, invalid, or revoked', async () => {
      const issued = await h.issueToken('temp');
      const created = await h.linkService.create({
        source: 'https://example.com/protected',
        slug: 'prot',
      });
      const linkId = created.data!.id;

      // Missing Authorization header
      expect(
        (
          await h.request('/links', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ source: 'https://example.com/a' }),
          })
        ).status,
      ).toBe(401);

      expect((await h.request(`/links/${linkId}`, { method: 'DELETE' })).status).toBe(401);

      // Invalid Bearer token
      expect(
        (
          await h.request('/links', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: 'Bearer l3_invalid_token_value',
            },
            body: JSON.stringify({ source: 'https://example.com/a' }),
          })
        ).status,
      ).toBe(401);

      expect(
        (
          await h.request(`/links/${linkId}`, {
            method: 'DELETE',
            headers: { authorization: 'Bearer l3_invalid_token_value' },
          })
        ).status,
      ).toBe(401);

      // Revoked Bearer token
      await h.authService.revokeTokenById(issued.id);

      expect(
        (
          await h.request('/links', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${issued.accessToken}`,
            },
            body: JSON.stringify({ source: 'https://example.com/a' }),
          })
        ).status,
      ).toBe(401);

      expect(
        (
          await h.request(`/links/${linkId}`, {
            method: 'DELETE',
            headers: { authorization: `Bearer ${issued.accessToken}` },
          })
        ).status,
      ).toBe(401);
    });

    it('returns 422 when POST /links receives an invalid body (source shorter than 5 chars)', async () => {
      const { accessToken } = await h.issueToken();

      const res = await h.request('/links', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ source: 'abc' }),
      });

      expect(res.status).toBe(422);
      const json = (await res.json()) as {
        errors: Array<{ path?: string; summary?: string }>;
      };
      expect(Array.isArray(json.errors)).toBe(true);
      expect(json.errors[0]?.path).toBe('/source');
    });

    it('rejects previously valid token on /links after POST /auth/logout', async () => {
      const { accessToken } = await h.issueToken('logout-session');
      const created = await h.linkService.create({
        source: 'https://example.com/after-logout',
        slug: 'after-logout',
      });
      const linkId = created.data!.id;

      const logoutRes = await h.request('/auth/logout', {
        method: 'POST',
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(logoutRes.status).toBe(200);

      const postRes = await h.request('/links', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ source: 'https://example.com/should-fail' }),
      });
      expect(postRes.status).toBe(401);

      const delRes = await h.request(`/links/${linkId}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(delRes.status).toBe(401);
    });

    it('rejects previously valid token on /links after POST /auth/tokens/revoke-all', async () => {
      const { accessToken } = await h.issueToken('revoke-all-session');
      const created = await h.linkService.create({
        source: 'https://example.com/after-revoke-all',
        slug: 'after-revoke-all',
      });
      const linkId = created.data!.id;

      h.advanceMs(30_000);
      const revokeCode = generateTotpCode(h.nowMs);
      const revokeAllRes = await h.request('/auth/tokens/revoke-all', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: revokeCode }),
      });
      expect(revokeAllRes.status).toBe(200);

      const postRes = await h.request('/links', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ source: 'https://example.com/should-fail' }),
      });
      expect(postRes.status).toBe(401);

      const delRes = await h.request(`/links/${linkId}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(delRes.status).toBe(401);
    });

    it('authenticates POST /links and DELETE /links/:id using Cookie only (no Authorization header)', async () => {
      const { accessToken } = await h.issueToken('cookie-links');
      const cookie = `${AUTH_COOKIE_NAME}=${accessToken}`;

      const createRes = await h.request('/links', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie,
        },
        body: JSON.stringify({
          source: 'https://example.com/cookie-created',
          slug: 'cookie-slug',
        }),
      });
      expect(createRes.status).toBe(200);
      const created = (await createRes.json()) as {
        errors: boolean;
        data: { id: string; slug: string };
      };
      expect(created.errors).toBe(false);
      expect(created.data.slug).toBe('cookie-slug');

      const deleteRes = await h.request(`/links/${created.data.id}`, {
        method: 'DELETE',
        headers: { cookie },
      });
      expect(deleteRes.status).toBe(200);
      const deleteJson = (await deleteRes.json()) as { errors: boolean };
      expect(deleteJson.errors).toBe(false);
    });
  });
});
