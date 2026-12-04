import { linkService } from '@/service';
import { Elysia, NotFoundError, t } from 'elysia';
import {
  CreateLinkRequest,
  CreateLinkResponse,
  GetLinkResponse,
  WebResponse,
} from '@/model';
import { jwt } from '@elysiajs/jwt';

const authHeadersSchema = t.Object({
  authorization: t.String({
    example: 'Bearer <JWT>',
    description: 'Bearer pattern auth or use Authorization with Bearer schema',
  }),
});

const unauthorizedResponseSchema = {
  description: 'Unauthorized',
  content: {
    'application/json': {
      schema: t.Object({
        message: t.String(),
        errors: t.Boolean({
          example: true,
        }),
      }),
    },
  },
};

/**
 * Verifies a Bearer JWT from an Authorization header.
 */
async function verifyBearerJwt(
  authorization: string,
  jwt: { verify: (token?: string) => Promise<unknown> },
): Promise<boolean> {
  const parts = authorization.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || !parts[1]) {
    return false;
  }
  const verified = await jwt.verify(parts[1]);
  return Boolean(verified);
}

export const controller = new Elysia()
  .use(
    jwt({
      name: 'jwt',
      secret: process.env.JWT_SECRET!,
      exp: '1 year',
      schema: t.Object({
        apiKey: t.String(),
      }),
    }),
  )
  .post(
    '/links',
    async ({ jwt, error, body, headers }) => {
      if (!(await verifyBearerJwt(headers.authorization, jwt))) {
        return error(401, {
          errors: true,
          message: 'Unauthorized',
        });
      }
      return await linkService.create(body);
    },
    {
      body: CreateLinkRequest,
      headers: authHeadersSchema,
      detail: {
        tags: ['Links'],
        security: [{ jwt: [] }],
        responses: {
          200: {
            description: 'Link created',
            content: {
              'application/json': {
                schema: t.Object({
                  message: t.String(),
                  errors: t.Boolean(),
                  data: CreateLinkResponse,
                }),
              },
            },
          },
          422: {
            description: 'INVALID REQUEST',
            content: {
              'application/json': {
                schema: t.Object({
                  message: t.String({
                    example: 'VALIDATION ERROR',
                  }),
                  errors: t.Boolean({
                    example: true,
                  }),
                  data: t.Array(
                    t.Object({
                      summary: t.String(),
                      detail: t.Object({}),
                    }),
                  ),
                }),
              },
            },
          },
          401: unauthorizedResponseSchema,
        },
        description: 'Create a short link',
      },
    },
  )
  .get(
    '/',
    ({ redirect }) => {
      return redirect('/ui');
    },
    {
      detail: {
        hide: true,
      },
    },
  )
  .get(
    '/links',
    async ({ query }) => {
      const { page, perpage, search } = query;
      return linkService.list(page, perpage, search);
    },
    {
      query: t.Object({
        page: t.Optional(t.Number()),
        perpage: t.Optional(t.Number()),
        search: t.Optional(t.String()),
      }),
      detail: {
        tags: ['Links'],
        responses: {
          200: {
            description: 'List of Links',
            content: {
              'application/json': {
                schema: t.Object({
                  message: t.String(),
                  errors: t.Boolean(),
                  data: GetLinkResponse,
                }),
              },
            },
          },
        },
      },
    },
  )
  .delete(
    '/links/:id',
    async ({ jwt, error, params, headers }) => {
      if (!(await verifyBearerJwt(headers.authorization, jwt))) {
        return error(401, {
          errors: true,
          message: 'Unauthorized',
        });
      }
      return linkService.destroy(params.id);
    },
    {
      params: t.Object({
        id: t.String(),
      }),
      headers: authHeadersSchema,
      detail: {
        tags: ['Links'],
        security: [{ jwt: [] }],
        responses: {
          401: unauthorizedResponseSchema,
          200: {
            description: 'Link deleted',
            content: {
              'application/json': {
                schema: t.Object({
                  message: t.String(),
                  errors: t.Boolean(),
                }),
              },
            },
          },
          422: {
            description: 'INVALID REQUEST',
            content: {
              'application/json': {
                schema: t.Object({
                  message: t.String({
                    example: 'VALIDATION ERROR',
                  }),
                  errors: t.Boolean({
                    example: true,
                  }),
                  data: t.Array(
                    t.Object({
                      summary: t.String(),
                      detail: t.Object({}),
                    }),
                  ),
                }),
              },
            },
          },
          404: {
            description: 'Link not found',
            content: {
              'application/json': {
                schema: t.Object({
                  message: t.String(),
                  errors: t.Boolean(),
                }),
              },
            },
          },
        },
      },
    },
  )
  .get(
    '/:slug',
    async ({ params, redirect }) => {
      const url = await linkService.getURL(params.slug);

      if (!url) {
        throw new NotFoundError('link not found');
      }
      return redirect(url);
    },
    {
      params: t.Object({
        slug: t.String(),
      }),
      detail: {
        tags: ['Links'],
        responses: {
          302: {
            description: 'Redirected',
            headers: {
              location: t.String(),
            },
          },
          404: {
            description: 'Url Not found',
            content: {
              'application/json': {
                schema: t.Object({
                  message: t.String(),
                  errors: t.Boolean(),
                }),
              },
            },
          },
        },
        description: 'Redirect to source link',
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
