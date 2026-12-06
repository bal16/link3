import { Elysia } from 'elysia';
import { openapi } from '@elysiajs/openapi';
import { createAuthController } from '@/auth.controller';
import { type AuthService } from '@/auth.service';
import { createController } from '@/controller';
import { type LinkService } from '@/service';
import { BASE_URL } from '../const';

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
            { name: 'Links', description: 'Links' },
          ],
          components: {
            securitySchemes: {
              bearerAuth: {
                type: 'http',
                scheme: 'bearer',
                bearerFormat: 'Opaque Token',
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
          layout: 'classic',
        },
      }),
    )
    .use(createAuthController(deps?.authService))
    .use(createController({ linkService: deps?.linkService, authService: deps?.authService }))
    .onError(({ code, error }) => {
      const res = {
        errors: true,
        message: 'Unhandled error',
        data: null,
      };
      if (code === 'NOT_FOUND') {
        res.message = error.message;
        return res;
      }
      if (code === 401) {
        res.message = `${error.response}`;
        return res;
      }
    });
}

const app = createApp();

export default app;
