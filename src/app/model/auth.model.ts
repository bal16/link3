import { t } from 'elysia';

export const CreateTokenRequest = t.Object({
  code: t.String({
    pattern: '^\\d{6}$',
    description: '6-digit TOTP code',
    example: '123456',
  }),
  label: t.Optional(
    t.String({
      minLength: 1,
      maxLength: 64,
      description: 'Optional human-readable label for the token',
      example: 'CLI laptop',
    }),
  ),
  ttlSeconds: t.Optional(
    t.Union([
      t.Integer({
        minimum: 60,
        maximum: 31536000,
        description: 'Token lifetime in seconds (60s to 365d). Omit for default 86400s.',
      }),
      t.Null(),
    ]),
  ),
});

export const RevokeAllTokensRequest = t.Object({
  code: t.String({
    pattern: '^\\d{6}$',
    description: '6-digit TOTP code',
    example: '123456',
  }),
});

export const CreateTokenResponse = t.Object({
  id: t.String(),
  accessToken: t.String(),
  tokenPreview: t.String(),
  label: t.Nullable(t.String()),
  expiresAt: t.Nullable(t.String()),
  createdAt: t.String(),
});

export const TokenListItem = t.Object({
  id: t.String(),
  tokenPreview: t.String(),
  label: t.Nullable(t.String()),
  isCurrent: t.Boolean(),
  expiresAt: t.Nullable(t.String()),
  lastUsedAt: t.Nullable(t.String()),
  createdAt: t.String(),
});

export const RevokeAllTokensResponse = t.Object({
  revokedCount: t.Number(),
});

export type CreateTokenRequest = typeof CreateTokenRequest.static;
export type RevokeAllTokensRequest = typeof RevokeAllTokensRequest.static;
export type CreateTokenResponse = typeof CreateTokenResponse.static;
export type TokenListItem = typeof TokenListItem.static;
export type RevokeAllTokensResponse = typeof RevokeAllTokensResponse.static;
