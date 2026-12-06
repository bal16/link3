import { Elysia } from 'elysia';
import { openapi } from '@elysiajs/openapi';
import { createAuthController } from '@/auth.controller';
import { type AuthService } from '@/auth.service';
import { createController } from '@/controller';
import { formatErrorResponse } from '@/http';
import { type LinkService } from '@/service';
import { BASE_URL } from '../const';
import { AUTH_COOKIE_NAME } from '../lib/token';

export function createApp(deps?: { linkService?: LinkService; authService?: AuthService }) {
  return new Elysia()
    .use(
      openapi({
        documentation: {
          info: {
            title: 'Link3 API Spec',
            description:
              'Link3 is a simple link shortener built with Bun, Elysia, Prisma, and PostgreSQL.',
            version: '1.0.0',
          },
          servers: [{ url: BASE_URL }],
          tags: [
            { name: 'Auth', description: 'TOTP authentication and revocable access tokens' },
            {
              name: 'Links',
              description: 'Short link creation, listing, redirection, and deletion',
            },
          ],
          components: {
            securitySchemes: {
              bearerAuth: {
                type: 'http',
                scheme: 'bearer',
                bearerFormat: 'Opaque Token',
              },
              cookieAuth: {
                type: 'apiKey',
                in: 'cookie',
                name: AUTH_COOKIE_NAME,
              },
            },
          },
        },
        path: '/ui',
        scalar: {
          defaultHttpClient: {
            targetKey: 'js',
            clientKey: 'axios',
          },
          layout: 'modern',
          persistAuth: true,
        },
      }),
    )
    .use(createAuthController(deps?.authService))
    .use(createController({ linkService: deps?.linkService, authService: deps?.authService }))
    .onError(({ code, error }) => formatErrorResponse(code, error, { handleValidation: false }));
}

const app = createApp();

export default app;
