import { Elysia } from 'elysia';
import { openapi } from '@elysiajs/openapi';
import { authController } from '@/auth.controller';
import { controller } from '@/controller';
import { BASE_URL } from '../const';

const app = new Elysia()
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
  .use(authController)
  .use(controller)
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

export default app;
