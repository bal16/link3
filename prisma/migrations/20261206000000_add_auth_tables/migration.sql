-- CreateTable
CREATE TABLE "access_tokens" (
    "id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "token_preview" TEXT NOT NULL,
    "label" TEXT,
    "expires_at" TIMESTAMP(3),
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "access_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_state" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "last_used_counter" INTEGER,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auth_state_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "access_tokens_token_hash_key" ON "access_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "access_tokens_revoked_at_expires_at_idx" ON "access_tokens"("revoked_at", "expires_at");
