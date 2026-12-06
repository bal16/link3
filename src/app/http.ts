import { type TSchema, t } from 'elysia';
import { type WebResponse } from '@/model';

export const bearerAuthHeadersSchema = t.Object({
  authorization: t.Optional(
    t.String({
      example: 'Bearer l3_<token>',
      description: 'Bearer opaque access token (format: Bearer l3_<token>)',
    }),
  ),
});

export const errorResponseSchema = t.Object({
  message: t.String(),
  errors: t.Boolean({ example: true }),
});

export const messageResponseSchema = t.Object({
  message: t.String(),
  errors: t.Boolean({ example: false }),
});

export function okResponseSchema<T extends TSchema>(data: T) {
  return t.Object({
    message: t.String(),
    errors: t.Boolean({ example: false }),
    data,
  });
}

export function getClientIp(headers: Record<string, string | undefined>): string {
  const forwardedFor = headers['x-forwarded-for'];
  if (forwardedFor) {
    const first = forwardedFor.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = headers['x-real-ip']?.trim();
  if (realIp) return realIp;
  return 'unknown';
}

interface ValidationErrorLike {
  code: string;
  all: ReadonlyArray<{ summary?: string; schema?: unknown }>;
}

export function formatErrorResponse(
  code: string | number,
  error: unknown,
  options?: { handleValidation?: boolean },
): WebResponse<unknown> | undefined {
  if (code === 'NOT_FOUND' && error instanceof Error) {
    return { errors: true, message: error.message };
  }
  if (code === 401 && typeof error === 'object' && error !== null && 'response' in error) {
    return { errors: true, message: String((error as { response: unknown }).response) };
  }
  if (
    options?.handleValidation !== false &&
    code === 'VALIDATION' &&
    typeof error === 'object' &&
    error !== null &&
    'all' in error &&
    'code' in error
  ) {
    const validationError = error as ValidationErrorLike;
    return {
      errors: true,
      message: `${validationError.code} ERROR`,
      data: validationError.all.map((err) => {
        if (typeof err.summary !== 'undefined') {
          return { summary: err.summary, detail: err.schema };
        }
        return undefined;
      }),
    };
  }
  return undefined;
}
