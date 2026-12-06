<div align="center">

<img src="https://shieldcn.dev/header/surface.svg?title=Link3&subtitle=Simple%20link%20shortener%20API%20built%20with%20Bun%2C%20Elysia%2C%20Prisma%2C%20and%20PostgreSQL&logo=lu:Link2&theme=zinc" alt="Link3 — Simple link shortener API" width="100%" />

<p><strong>A fast, minimal URL shortener API.</strong> Built with Bun and Elysia, backed by Prisma 7 and PostgreSQL, with TOTP-backed revocable access tokens and interactive Scalar OpenAPI docs.</p>

<p>
  <a href="https://github.com/bal16/link3/stargazers"><img alt="GitHub stars" src="https://shieldcn.dev/github/stars/bal16/link3.svg?variant=secondary&amp;logo=github" /></a>
  <a href="https://github.com/bal16/link3/commits/main"><img alt="Last commit" src="https://shieldcn.dev/github/last-commit/bal16/link3.svg?variant=secondary" /></a>
  <a href="https://bun.sh"><img alt="Bun" src="https://shieldcn.dev/badge/Bun-1.4-000000.svg?logo=bun&amp;logoColor=white" /></a>
  <a href="https://elysiajs.com"><img alt="Elysia" src="https://shieldcn.dev/badge/Elysia-1.4-3B82F6.svg?logo=lu:Zap" /></a>
  <a href="https://www.prisma.io"><img alt="Prisma 7" src="https://shieldcn.dev/badge/Prisma-7-2D3748.svg?logo=prisma&amp;logoColor=white" /></a>
  <a href="https://www.postgresql.org"><img alt="PostgreSQL" src="https://shieldcn.dev/badge/PostgreSQL-Database-4169E1.svg?logo=postgresql&amp;logoColor=white" /></a>
  <a href="https://www.typescriptlang.org"><img alt="TypeScript" src="https://shieldcn.dev/badge/TypeScript-Strict-3178C6.svg?logo=typescript&amp;logoColor=white" /></a>
  <img alt="TOTP Auth" src="https://shieldcn.dev/badge/Auth-TOTP%20%2B%20Opaque%20Token-7C3AED.svg?logo=lu:KeyRound" />
  <img alt="Scalar OpenAPI" src="https://shieldcn.dev/badge/Docs-Scalar%20OpenAPI-0F766E.svg?logo=lu:BookOpen" />
</p>

</div>

## Why Link3?

Most URL shortener services either lock API access behind paid tiers, inject third-party tracking, or require heavy setup just to self-host a few endpoints.

**Link3** keeps it minimal: a lightweight, self-hosted URL shortener API built on Bun, Elysia, Prisma 7, and PostgreSQL. You get single-admin TOTP authentication with revocable opaque access tokens (supporting both `Bearer` headers and `HttpOnly` cookies), automatic collision-safe slug generation, paginated search, and built-in Scalar OpenAPI docs out of the box—without unnecessary bloat.

## Features

- **TOTP + Revocable Opaque Access Tokens**: Authenticate with a 6-digit TOTP code (`otpauth`) to mint `l3_...` opaque tokens stored as SHA-256 hashes in PostgreSQL, with anti-replay counter tracking and per-IP rate limiting (5 failed attempts / 15 min).
- **Hybrid Bearer & `HttpOnly` Cookie Auth**: `POST /auth/token` automatically sets an `HttpOnly` `link3_token` cookie for seamless `/ui` usage, while CLI scripts and automation can use `Authorization: Bearer l3_<token>` (with flexible TTL or non-expiring labeled tokens).
- **Granular & Emergency Revocation**: List active sessions (`GET /auth/tokens`), revoke a single token (`DELETE /auth/tokens/:id`), log out the current session (`POST /auth/logout`), or kill all active tokens immediately with a TOTP code (`POST /auth/tokens/revoke-all`).
- **Short Link Creation**: Generate random 6-character slugs with `nanoid` or supply a custom slug (automatically appends a 3-character suffix if the slug already exists).
- **Fast Redirects & Search**: `GET /:slug` resolves the target URL and responds with HTTP `302`; `GET /links` supports `page`, `perpage`, and `search` across both `source` and `slug`.
- **Interactive API Docs**: Built-in OpenAPI specification powered by `@elysiajs/openapi` with modern Scalar UI at `/ui` (`GET /` redirects there automatically).

## Tech Stack

| Layer                     | Technology                                                             |
| ------------------------- | ---------------------------------------------------------------------- |
| Runtime & Package Manager | [Bun](https://bun.sh) (`bun@1.4.4`)                                    |
| Web Framework             | [Elysia](https://elysiajs.com) (`1.4`)                                 |
| Authentication            | `otpauth` (TOTP) + SHA-256 revocable opaque tokens (`Bearer` / Cookie) |
| API Documentation         | `@elysiajs/openapi` (Scalar UI — modern layout)                        |
| ORM & Database            | [Prisma 7](https://www.prisma.io) (`@prisma/adapter-pg`) + PostgreSQL  |
| ID & Slug Generation      | `nanoid`                                                               |
| Code Quality & Testing    | Oxlint, Oxfmt, TypeScript, `bun:test`                                  |

## Project Structure

```text
link3/
├── prisma/
│   ├── migrations/              # SQL migration history
│   └── schema.prisma            # Link, AccessToken, and AuthState models
├── prisma.config.ts             # Prisma 7 CLI & datasource configuration
├── src/
│   ├── app/
│   │   ├── model/               # Elysia TypeBox request/response schemas
│   │   ├── auth.controller.ts   # /auth/* routes & TOTP rate-limit handling
│   │   ├── auth.repository.ts   # Prisma store for AccessToken & AuthState
│   │   ├── auth.service.ts      # Token issuance, verification, and revocation
│   │   ├── controller.ts        # /links and /:slug routes
│   │   ├── http.ts              # Shared HTTP schemas, IP helper, error formatter
│   │   ├── repository.ts        # PrismaPg client & Link repository
│   │   ├── server.ts            # Elysia app, Scalar OpenAPI setup
│   │   └── service.ts           # Link business logic (slug generation, pagination)
│   ├── lib/
│   │   ├── rate-limiter.ts      # Sliding-window IP rate limiter
│   │   ├── token.ts             # Opaque token generation, SHA-256 hashing, cookies
│   │   └── totp.ts              # otpauth TOTP verification & setup helpers
│   ├── scripts/
│   │   └── setup-totp.ts        # CLI script to generate TOTP_SECRET + terminal QR
│   ├── const.ts                 # BASE_URL configuration
│   └── index.ts                 # App entrypoint (port 3000)
├── test/                        # Unit & in-memory HTTP feature tests
├── .env.example                 # Environment variable template
└── package.json
```

## Getting Started

### Prerequisites

- [Bun](https://bun.sh) (`>= 1.4`)
- PostgreSQL database (e.g., Neon, Supabase, or local PostgreSQL)

### Installation

1. Clone the repository:

   ```bash
   git clone https://github.com/bal16/link3.git
   cd link3
   ```

2. Install dependencies (automatically generates the Prisma 7 client via `postinstall`):

   ```bash
   bun install
   ```

3. Generate your TOTP secret and scan the QR code in your authenticator app (Google Authenticator, 2FAS, Ente Auth, Bitwarden, etc.):

   ```bash
   bun run auth:totp-setup
   ```

4. Configure environment variables:

   ```bash
   cp .env.example .env
   ```

   Fill in `.env` with your PostgreSQL URLs and generated `TOTP_SECRET`:

   ```env
   DATABASE_URL=""   # Pooled PostgreSQL connection string (runtime)
   DIRECT_URL=""     # Direct PostgreSQL connection string (migrations)
   TOTP_SECRET=""    # Base32 TOTP secret from `bun run auth:totp-setup`
   ```

5. Apply database migrations:

   ```bash
   bunx prisma migrate deploy
   ```

### Running Locally

Start the development server with hot reload:

```bash
bun run dev
```

Or run in production mode:

```bash
bun run start
```

The server listens on `http://localhost:3000` and redirects `/` to the interactive Scalar OpenAPI docs at `http://localhost:3000/ui`.

## API Endpoints

| Method   | Endpoint                  | Auth               | Description                                                                 |
| -------- | ------------------------- | ------------------ | --------------------------------------------------------------------------- |
| `GET`    | `/`                       | Public             | Redirects to `/ui`                                                          |
| `GET`    | `/ui`                     | Public             | Interactive Scalar OpenAPI documentation                                    |
| `GET`    | `/ui/json`                | Public             | Raw OpenAPI JSON specification                                              |
| `POST`   | `/auth/token`             | TOTP (`body.code`) | Issue a revocable `l3_...` access token and set `HttpOnly` cookie           |
| `POST`   | `/auth/tokens/revoke-all` | TOTP (`body.code`) | Emergency revoke all active access tokens and clear cookie                  |
| `GET`    | `/auth/tokens`            | `Bearer` or Cookie | List active access tokens (`id`, `label`, `tokenPreview`, `isCurrent`, TTL) |
| `DELETE` | `/auth/tokens/:id`        | `Bearer` or Cookie | Revoke a specific access token by `id`                                      |
| `POST`   | `/auth/logout`            | `Bearer` or Cookie | Revoke the currently used access token and clear cookie                     |
| `POST`   | `/links`                  | `Bearer` or Cookie | Create a short link (`source`, optional `slug`)                             |
| `GET`    | `/links`                  | Public             | List links with `page`, `perpage`, and `search` query params                |
| `DELETE` | `/links/:id`              | `Bearer` or Cookie | Delete a link by `id`                                                       |
| `GET`    | `/:slug`                  | Public             | Redirect (`302`) to the original `source` URL                               |

### Example: Authenticate & Create a Short Link

1. Exchange a 6-digit TOTP code for an access token (default TTL is 24 hours; pass `"ttlSeconds": null` for a non-expiring CLI token):

   ```bash
   curl -X POST http://localhost:3000/auth/token \
     -H "Content-Type: application/json" \
     -d '{
       "code": "123456",
       "label": "cli-laptop"
     }'
   ```

2. Create a short link with the issued `l3_...` token (or skip the header when using `/ui`, since `POST /auth/token` sets an `HttpOnly` cookie automatically):

   ```bash
   curl -X POST http://localhost:3000/links \
     -H "Authorization: Bearer l3_<token>" \
     -H "Content-Type: application/json" \
     -d '{
       "source": "https://github.com/bal16/link3",
       "slug": "link3"
     }'
   ```

## Available Scripts

| Script            | Command                   | Description                                            |
| ----------------- | ------------------------- | ------------------------------------------------------ |
| `dev`             | `bun run dev`             | Start dev server with `--watch`                        |
| `start`           | `bun run start`           | Start production server                                |
| `test`            | `bun test`                | Run unit & in-memory HTTP feature tests                |
| `auth:totp-setup` | `bun run auth:totp-setup` | Generate a new `TOTP_SECRET`, `otpauth://` URI, and QR |
| `db:generate`     | `bun run db:generate`     | Generate Prisma 7 Client (`src/generated/prisma`)      |
| `db:migrate`      | `bun run db:migrate`      | Run Prisma migrations (`migrate dev`)                  |
| `db:studio`       | `bun run db:studio`       | Open Prisma Studio                                     |
| `lint`            | `bun run lint`            | Lint codebase with Oxlint                              |
| `lint:fix`        | `bun run lint:fix`        | Lint and auto-fix with Oxlint                          |
| `format`          | `bun run format`          | Format files with Oxfmt                                |
| `format:check`    | `bun run format:check`    | Check formatting with Oxfmt                            |
| `typecheck`       | `bun run typecheck`       | Type-check with `tsc --noEmit`                         |
| `check`           | `bun run check`           | Run `lint`, `format:check`, and `typecheck`            |
