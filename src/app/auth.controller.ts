import { Elysia, status, t } from 'elysia';
import { type AuthService, authService } from '@/auth.service';
import {
  bearerAuthHeadersSchema,
  errorResponseSchema,
  formatErrorResponse,
  getClientIp,
  messageResponseSchema,
  okResponseSchema,
} from '@/http';
import {
  CreateTokenRequest,
  CreateTokenResponse,
  RevokeAllTokensRequest,
  RevokeAllTokensResponse,
  TokenListItem,
} from '@/model';
import { buildAuthCookie, buildClearAuthCookie } from '../lib/token';
import { InvalidTotpError, TotpNotConfiguredError } from '../lib/totp';

export { bearerAuthHeadersSchema };

const totpErrorResponses = {
  401: errorResponseSchema,
  429: errorResponseSchema,
  503: errorResponseSchema,
};

export function createAuthController(service: AuthService = authService) {
  const runTotpProtected = async <T>(
    headers: Record<string, string | undefined>,
    set: { headers: Record<string, string | number> },
    message: string,
    action: () => Promise<T>,
  ) => {
    const ip = getClientIp(headers);
    const limit = service.rateLimiter.check(ip);
    if (!limit.allowed) {
      set.headers['retry-after'] = String(limit.retryAfterSeconds ?? 1);
      return status(429, {
        errors: true,
        message: 'Too many failed TOTP attempts. Please try again later.',
      });
    }

    try {
      const data = await action();
      service.rateLimiter.reset(ip);
      return { message, errors: false, data };
    } catch (error) {
      if (error instanceof TotpNotConfiguredError) {
        return status(503, { errors: true, message: error.message });
      }
      if (error instanceof InvalidTotpError) {
        service.rateLimiter.recordFailure(ip);
        return status(401, { errors: true, message: error.message });
      }
      throw error;
    }
  };

  const withAuth = async <T>(
    headers: { authorization?: string },
    request: Request,
    action: (tokenId: string) => Promise<T>,
  ) => {
    const cookieHeader = request.headers.get('cookie') ?? undefined;
    const token = await service.verifyAccessToken(headers.authorization, cookieHeader);
    if (!token) {
      return status(401, { errors: true, message: 'Unauthorized' });
    }
    return action(token.id);
  };

  return new Elysia({ name: 'auth-controller' })
    .post(
      '/auth/token',
      ({ body, headers, set }) =>
        runTotpProtected(headers, set, 'Access token created', async () => {
          const data = await service.issueToken(body);
          set.headers['set-cookie'] = buildAuthCookie(data.accessToken, {
            expiresAt: data.expiresAt,
          });
          return data;
        }),
      {
        body: CreateTokenRequest,
        response: { 200: okResponseSchema(CreateTokenResponse), ...totpErrorResponses },
        detail: {
          tags: ['Auth'],
          summary: 'Issue access token via TOTP',
          description:
            'Exchanges a valid 6-digit TOTP code for a revocable opaque Bearer access token.',
        },
      },
    )
    .post(
      '/auth/tokens/revoke-all',
      ({ body, headers, set }) =>
        runTotpProtected(headers, set, 'All access tokens revoked', async () => {
          const data = await service.revokeAllTokens(body.code);
          set.headers['set-cookie'] = buildClearAuthCookie();
          return data;
        }),
      {
        body: RevokeAllTokensRequest,
        response: { 200: okResponseSchema(RevokeAllTokensResponse), ...totpErrorResponses },
        detail: {
          tags: ['Auth'],
          summary: 'Revoke all active access tokens via TOTP',
          description: 'Verifies a 6-digit TOTP code and revokes all active access tokens.',
        },
      },
    )
    .get(
      '/auth/tokens',
      ({ headers, request }) =>
        withAuth(headers, request, async (id) => ({
          message: 'Active tokens retrieved',
          errors: false,
          data: await service.listActiveTokens(id),
        })),
      {
        headers: bearerAuthHeadersSchema,
        response: { 200: okResponseSchema(t.Array(TokenListItem)), 401: errorResponseSchema },
        detail: {
          tags: ['Auth'],
          summary: 'List active access tokens',
          security: [{ bearerAuth: [] }, { cookieAuth: [] }],
        },
      },
    )
    .delete(
      '/auth/tokens/:id',
      ({ params, headers, request }) =>
        withAuth(headers, request, async () => {
          await service.revokeTokenById(params.id);
          return { message: 'Token revoked', errors: false };
        }),
      {
        params: t.Object({ id: t.String() }),
        headers: bearerAuthHeadersSchema,
        response: {
          200: messageResponseSchema,
          401: errorResponseSchema,
          404: errorResponseSchema,
        },
        detail: {
          tags: ['Auth'],
          summary: 'Revoke a specific access token',
          security: [{ bearerAuth: [] }, { cookieAuth: [] }],
        },
      },
    )
    .post(
      '/auth/logout',
      ({ headers, request, set }) =>
        withAuth(headers, request, async (id) => {
          await service.revokeCurrentToken(id);
          set.headers['set-cookie'] = buildClearAuthCookie();
          return { message: 'Logged out', errors: false };
        }),
      {
        headers: bearerAuthHeadersSchema,
        response: { 200: messageResponseSchema, 401: errorResponseSchema },
        detail: {
          tags: ['Auth'],
          summary: 'Revoke current access token',
          security: [{ bearerAuth: [] }, { cookieAuth: [] }],
        },
      },
    )
    .onError(({ code, error }) => formatErrorResponse(code, error));
}

export const authController = createAuthController();
