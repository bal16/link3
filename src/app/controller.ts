import { type LinkService, linkService } from '@/service';
import { type AuthService, authService } from '@/auth.service';
import { Elysia, NotFoundError, t } from 'elysia';
import { CreateLinkRequest, CreateLinkResponse, GetLinkResponse, WebResponse } from '@/model';

const authHeadersSchema = t.Object({
  authorization: t.Optional(
    t.String({
      example: 'Bearer l3_<token>',
      description: 'Bearer pattern auth or use Authorization with Bearer schema',
    }),
  ),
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

export function createController(deps?: { linkService?: LinkService; authService?: AuthService }) {
  const links = deps?.linkService ?? linkService;
  const auth = deps?.authService ?? authService;

  return new Elysia()
    .post(
      '/links',
      async ({ status, body, headers }) => {
        if (!(await auth.verifyAccessToken(headers.authorization))) {
          return status(401, {
            errors: true,
            message: 'Unauthorized',
          });
        }
        return await links.create(body);
      },
      {
        body: CreateLinkRequest,
        headers: authHeadersSchema,
        detail: {
          tags: ['Links'],
          security: [{ bearerAuth: [] }],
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
        return links.list(page, perpage, search);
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
      async ({ status, params, headers }) => {
        if (!(await auth.verifyAccessToken(headers.authorization))) {
          return status(401, {
            errors: true,
            message: 'Unauthorized',
          });
        }
        return links.destroy(params.id);
      },
      {
        params: t.Object({
          id: t.String(),
        }),
        headers: authHeadersSchema,
        detail: {
          tags: ['Links'],
          security: [{ bearerAuth: [] }],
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
        const url = await links.getURL(params.slug);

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
}

export const controller = createController();
