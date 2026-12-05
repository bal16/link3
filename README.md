<div align="center">

<img src="https://shieldcn.dev/header/surface.svg?title=Link3&subtitle=Simple%20link%20shortener%20API%20built%20with%20Bun%2C%20Elysia%2C%20Prisma%2C%20and%20PostgreSQL&logo=lu:Link2&theme=zinc" alt="Link3 — Simple link shortener API" width="100%" />

<p><strong>A fast, minimal URL shortener API.</strong> Built with Bun and Elysia, backed by Prisma and PostgreSQL, with JWT-protected link creation and interactive Scalar API docs.</p>

<p>
  <a href="https://github.com/bal16/link3/stargazers"><img alt="GitHub stars" src="https://shieldcn.dev/github/stars/bal16/link3.svg?variant=secondary&amp;logo=github" /></a>
  <a href="https://github.com/bal16/link3/commits/main"><img alt="Last commit" src="https://shieldcn.dev/github/last-commit/bal16/link3.svg?variant=secondary" /></a>
  <a href="https://bun.sh"><img alt="Bun" src="https://shieldcn.dev/badge/Bun-1.2-000000.svg?logo=bun&amp;logoColor=white" /></a>
  <a href="https://elysiajs.com"><img alt="Elysia" src="https://shieldcn.dev/badge/Elysia-API-3B82F6.svg?logo=lu:Zap" /></a>
  <a href="https://www.prisma.io"><img alt="Prisma 6" src="https://shieldcn.dev/badge/Prisma-6-2D3748.svg?logo=prisma&amp;logoColor=white" /></a>
  <a href="https://www.postgresql.org"><img alt="PostgreSQL" src="https://shieldcn.dev/badge/PostgreSQL-Database-4169E1.svg?logo=postgresql&amp;logoColor=white" /></a>
  <a href="https://www.typescriptlang.org"><img alt="TypeScript" src="https://shieldcn.dev/badge/TypeScript-Strict-3178C6.svg?logo=typescript&amp;logoColor=white" /></a>
  <img alt="JWT Auth" src="https://shieldcn.dev/badge/Auth-JWT-7C3AED.svg?logo=lu:KeyRound" />
  <img alt="Scalar OpenAPI" src="https://shieldcn.dev/badge/Docs-Scalar%20OpenAPI-0F766E.svg?logo=lu:BookOpen" />
</p>

</div>

## Why Link3?

Most URL shortener services either lock API access behind paid tiers, inject third-party tracking, or require heavy setup just to self-host a few endpoints.

**Link3** keeps it minimal: a lightweight, self-hosted URL shortener API built on Bun, Elysia, Prisma, and PostgreSQL. You get JWT-protected link creation, automatic collision-safe slug generation, paginated search, and built-in Scalar OpenAPI docs out of the box—without unnecessary bloat.

## Features

- **Short Link Creation**: Generate random 6-character slugs with `nanoid` or supply a custom slug (automatically appends a 3-character suffix if the slug already exists).
- **JWT-Protected Write**: `POST /links` requires a valid `Bearer <JWT>` token verified via `@elysiajs/jwt`.
- **Fast Redirects**: `GET /:slug` resolves the target URL from PostgreSQL and responds with HTTP `302` redirect.
- **Paginated Listing & Search**: `GET /links` supports `page`, `perpage`, and `search` filtering across both `source` and `slug`.
- **Interactive API Docs**: Built-in OpenAPI specification powered by `@elysiajs/swagger` and Scalar UI at `/ui` (`GET /` redirects there automatically).

## Tech Stack

| Layer                     | Technology                                     |
| ------------------------- | ---------------------------------------------- |
| Runtime & Package Manager | [Bun](https://bun.sh) (`bun@1.2.1`)            |
| Web Framework             | [Elysia](https://elysiajs.com)                 |
| Authentication            | `@elysiajs/jwt` (Bearer JWT)                   |
| API Documentation         | `@elysiajs/swagger` (Scalar UI)                |
| ORM & Database            | [Prisma 6](https://www.prisma.io) + PostgreSQL |
| ID & Slug Generation      | `nanoid`                                       |
| Code Quality              | ESLint, Prettier, TypeScript                   |

## Project Structure

```text
link3/
├── prisma/
│   ├── migrations/          # SQL migration history
│   └── schema.prisma        # Link model mapped to `links` table
├── src/
│   ├── app/
│   │   ├── model/           # Elysia TypeBox request/response schemas
│   │   ├── controller.ts    # Route handlers & OpenAPI definitions
│   │   ├── repository.ts    # Prisma data access layer
│   │   ├── server.ts        # Elysia app, Swagger/Scalar setup, error handler
│   │   └── service.ts       # Business logic (slug generation, pagination)
│   ├── const.ts             # BASE_URL configuration
│   └── index.ts             # App entrypoint (port 3000)
├── .env.example             # Environment variable template
└── package.json
```

## Getting Started

### Prerequisites

- [Bun](https://bun.sh) (`>= 1.2.1`)
- PostgreSQL database (or Supabase with pooled + direct connection strings)

### Installation

1. Clone the repository:

   ```bash
   git clone https://github.com/bal16/link3.git
   cd link3
   ```

2. Install dependencies:

   ```bash
   bun install
   ```

3. Configure environment variables:

   ```bash
   cp .env.example .env
   ```

   Fill in `.env` with your database and JWT settings:

   ```env
   DATABASE_URL=""   # Pooled PostgreSQL connection string
   DIRECT_URL=""     # Direct PostgreSQL connection string (for migrations)
   JWT_SECRET=""     # Secret key for signing & verifying JWTs
   ```

4. Generate Prisma client and run migrations:
   ```bash
   bun run db:generate
   bun run db:migrate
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

The server listens on `http://localhost:3000` and redirects `/` to the interactive API docs at `http://localhost:3000/ui`.

## API Endpoints

| Method   | Endpoint     | Auth           | Description                                                  |
| -------- | ------------ | -------------- | ------------------------------------------------------------ |
| `GET`    | `/`          | Public         | Redirects to `/ui`                                           |
| `GET`    | `/ui`        | Public         | Interactive Scalar OpenAPI documentation                     |
| `POST`   | `/links`     | `Bearer <JWT>` | Create a short link (`source`, optional `slug`)              |
| `GET`    | `/links`     | Public         | List links with `page`, `perpage`, and `search` query params |
| `DELETE` | `/links/:id` | Public         | Delete a link by `id`                                        |
| `GET`    | `/:slug`     | Public         | Redirect (`302`) to the original `source` URL                |

### Example: Create a Short Link

```bash
curl -X POST http://localhost:3000/links \
  -H "Authorization: Bearer <JWT>" \
  -H "Content-Type: application/json" \
  -d '{
    "source": "https://github.com/bal16/link3",
    "slug": "link3"
  }'
```

## Available Scripts

| Script        | Command               | Description                           |
| ------------- | --------------------- | ------------------------------------- |
| `dev`         | `bun run dev`         | Start dev server with `--watch`       |
| `start`       | `bun run start`       | Start production server               |
| `db:generate` | `bun run db:generate` | Generate Prisma Client                |
| `db:migrate`  | `bun run db:migrate`  | Run Prisma migrations (`migrate dev`) |
| `db:studio`   | `bun run db:studio`   | Open Prisma Studio                    |
| `lint`        | `bun run lint`        | Run ESLint with auto-fix              |
| `format`      | `bun run format`      | Format source files with Prettier     |
