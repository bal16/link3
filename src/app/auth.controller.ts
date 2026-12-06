import { Elysia, t } from 'elysia';
import {
  CreateTokenRequest,
  CreateTokenResponse,
  RevokeAllTokensRequest,
  RevokeAllTokensResponse,
  TokenListItem,
  type WebResponse,
} from '@/model';
import { type AuthService, authService } from '@/auth.service';
import { InvalidTotpError, TotpNotConfiguredError } from '../lib/totp';

export const bearerAuthHeadersSchema = t.Object({
  authorization: t.Optional(
    t.String({
      example: 'Bearer l3_<token>',
      description: 'Bearer opaque access token (format: Bearer l3_<token>)',
    }),
  ),
});

const errorResponseSchema = t.Object({
  message: t.String(),
  errors: t.Boolean({ example: true }),
});

function getClientIp(headers: Record<string, string | undefined>): string {
  const forwardedFor = headers['x-forwarded-for'];
  if (forwardedFor) {
    const first = forwardedFor.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = headers['x-real-ip']?.trim();
  if (realIp) return realIp;
  return 'unknown';
}

export function createAuthController(service: AuthService = authService) {
  return new Elysia({ name: 'auth-controller' })
    .post(
      '/auth/token',
      async ({ body, headers, set, status }) => {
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
          const data = await service.issueToken(body);
          service.rateLimiter.reset(ip);
          return {
            message: 'Access token created',
            errors: false,
            data,
          };
        } catch (error) {
          if (error instanceof TotpNotConfiguredError) {
            return status(503, {
              errors: true,
              message: error.message,
            });
          }
          if (error instanceof InvalidTotpError) {
            service.rateLimiter.recordFailure(ip);
            return status(401, {
              errors: true,
              message: error.message,
            });
          }
          throw error;
        }
      },
      {
        body: CreateTokenRequest,
        response: {
          200: t.Object({
            message: t.String(),
            errors: t.Boolean({ example: false }),
            data: CreateTokenResponse,
          }),
          401: errorResponseSchema,
          429: errorResponseSchema,
          503: errorResponseSchema,
        },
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
      async ({ body, headers, set, status }) => {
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
          const data = await service.revokeAllTokens(body.code);
          service.rateLimiter.reset(ip);
          return {
            message: 'All access tokens revoked',
            errors: false,
            data,
          };
        } catch (error) {
          if (error instanceof TotpNotConfiguredError) {
            return status(503, {
              errors: true,
              message: error.message,
            });
          }
          if (error instanceof InvalidTotpError) {
            service.rateLimiter.recordFailure(ip);
            return status(401, {
              errors: true,
              message: error.message,
            });
          }
          throw error;
        }
      },
      {
        body: RevokeAllTokensRequest,
        response: {
          200: t.Object({
            message: t.String(),
            errors: t.Boolean({ example: false }),
            data: RevokeAllTokensResponse,
          }),
          401: errorResponseSchema,
          429: errorResponseSchema,
          503: errorResponseSchema,
        },
        detail: {
          tags: ['Auth'],
          summary: 'Revoke all active access tokens via TOTP',
          description: 'Verifies a 6-digit TOTP code and revokes all active access tokens.',
        },
      },
    )
    .get(
      '/auth/tokens',
      async ({ headers, status }) => {
        const currentToken = await service.verifyAccessToken(headers.authorization);
        if (!currentToken) {
          return status(401, {
            errors: true,
            message: 'Unauthorized',
          });
        }

        const data = await service.listActiveTokens(currentToken.id);
        return {
          message: 'Active tokens retrieved',
          errors: false,
          data,
        };
      },
      {
        headers: bearerAuthHeadersSchema,
        response: {
          200: t.Object({
            message: t.String(),
            errors: t.Boolean({ example: false }),
            data: t.Array(TokenListItem),
          }),
          401: errorResponseSchema,
        },
        detail: {
          tags: ['Auth'],
          summary: 'List active access tokens',
          security: [{ bearerAuth: [] }],
        },
      },
    )
    .delete(
      '/auth/tokens/:id',
      async ({ params, headers, status }) => {
        const currentToken = await service.verifyAccessToken(headers.authorization);
        if (!currentToken) {
          return status(401, {
            errors: true,
            message: 'Unauthorized',
          });
        }

        await service.revokeTokenById(params.id);
        return {
          message: 'Token revoked',
          errors: false,
        };
      },
      {
        params: t.Object({
          id: t.String(),
        }),
        headers: bearerAuthHeadersSchema,
        response: {
          200: t.Object({
            message: t.String(),
            errors: t.Boolean({ example: false }),
          }),
          401: errorResponseSchema,
          404: errorResponseSchema,
        },
        detail: {
          tags: ['Auth'],
          summary: 'Revoke a specific access token',
          security: [{ bearerAuth: [] }],
        },
      },
    )
    .post(
      '/auth/logout',
      async ({ headers, status }) => {
        const currentToken = await service.verifyAccessToken(headers.authorization);
        if (!currentToken) {
          return status(401, {
            errors: true,
            message: 'Unauthorized',
          });
        }

        await service.revokeCurrentToken(currentToken.id);
        return {
          message: 'Logged out',
          errors: false,
        };
      },
      {
        headers: bearerAuthHeadersSchema,
        response: {
          200: t.Object({
            message: t.String(),
            errors: t.Boolean({ example: false }),
          }),
          401: errorResponseSchema,
        },
        detail: {
          tags: ['Auth'],
          summary: 'Revoke current access token',
          security: [{ bearerAuth: [] }],
        },
      },
    )
    .onError(({ code, error }) => {
      const res: WebResponse<unknown> = {
        errors: true,
        message: 'Unhandled error',
      };
      if (code === 'NOT_FOUND') {
        res.message = error.message;
        return res;
      }
      if (code === 401) {
        res.message = String(error.response);
        return res;
      }
      if (code === 'VALIDATION') {
        res.data = error.all.map((err) => {
          if (typeof err.summary != 'undefined')
            return { summary: err.summary, detail: err.schema };
        });
        res.message = `${error.code} ERROR`;
        return res;
      }
    });
}

export const authController = createAuthController();
