import { Elysia, NotFoundError, t } from 'elysia';
import { type AuthService, authService } from '@/auth.service';
import {
  bearerAuthHeadersSchema,
  errorResponseSchema,
  formatErrorResponse,
  messageResponseSchema,
  okResponseSchema,
} from '@/http';
import { CreateLinkRequest, CreateLinkResponse, GetLinkResponse } from '@/model';
import { type LinkService, linkService } from '@/service';

const listLinksResponseSchema = t.Object({
  message: t.String(),
  data: t.Optional(GetLinkResponse),
  page: t.Optional(
    t.Object({
      size: t.Number(),
      current: t.Number(),
      total: t.Number(),
      totalPage: t.Number(),
    }),
  ),
});

export function createController(deps?: { linkService?: LinkService; authService?: AuthService }) {
  const links = deps?.linkService ?? linkService;
  const auth = deps?.authService ?? authService;

  return new Elysia()
    .post(
      '/links',
      async ({ status, body, headers, request }) => {
        if (
          !(await auth.verifyAccessToken(
            headers.authorization,
            request.headers.get('cookie') ?? undefined,
          ))
        ) {
          return status(401, { errors: true, message: 'Unauthorized' });
        }
        const res = await links.create(body);
        return { message: res.message, errors: res.errors ?? false, data: res.data! };
      },
      {
        body: CreateLinkRequest,
        headers: bearerAuthHeadersSchema,
        response: {
          200: okResponseSchema(CreateLinkResponse),
          401: errorResponseSchema,
        },
        detail: {
          tags: ['Links'],
          security: [{ bearerAuth: [] }, { cookieAuth: [] }],
          description: 'Create a short link',
        },
      },
    )
    .get('/', ({ redirect }) => redirect('/ui'), {
      detail: { hide: true },
    })
    .get('/links', async ({ query }) => links.list(query.page, query.perpage, query.search), {
      query: t.Object({
        page: t.Optional(t.Number()),
        perpage: t.Optional(t.Number()),
        search: t.Optional(t.String()),
      }),
      response: {
        200: listLinksResponseSchema,
      },
      detail: { tags: ['Links'] },
    })
    .delete(
      '/links/:id',
      async ({ status, params, headers, request }) => {
        if (
          !(await auth.verifyAccessToken(
            headers.authorization,
            request.headers.get('cookie') ?? undefined,
          ))
        ) {
          return status(401, { errors: true, message: 'Unauthorized' });
        }
        const res = await links.destroy(params.id);
        return { message: res.message, errors: res.errors ?? false };
      },
      {
        params: t.Object({ id: t.String() }),
        headers: bearerAuthHeadersSchema,
        response: {
          200: messageResponseSchema,
          401: errorResponseSchema,
          404: errorResponseSchema,
        },
        detail: {
          tags: ['Links'],
          security: [{ bearerAuth: [] }, { cookieAuth: [] }],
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
        params: t.Object({ slug: t.String() }),
        detail: {
          tags: ['Links'],
          description: 'Redirect to source link',
          responses: {
            302: {
              description: 'Redirected',
              headers: { location: t.String() },
            },
            404: {
              description: 'Url Not found',
              content: {
                'application/json': { schema: errorResponseSchema },
              },
            },
          },
        },
      },
    )
    .onError(({ code, error }) => formatErrorResponse(code, error));
}

export const controller = createController();
