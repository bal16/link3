import { prisma } from '@/repository';

const AUTH_STATE_ID = 'singleton';

export interface AccessTokenRecord {
  id: string;
  tokenHash: string;
  tokenPreview: string;
  label: string | null;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface CreateAccessTokenInput {
  tokenHash: string;
  tokenPreview: string;
  label: string | null;
  expiresAt: Date | null;
}

export interface AuthTransaction {
  getLastUsedCounter(): Promise<number | null>;
  setLastUsedCounter(counter: number): Promise<void>;
  createAccessToken(data: CreateAccessTokenInput): Promise<AccessTokenRecord>;
  pruneOldTokens(cutoff: Date): Promise<number>;
  revokeAllActiveTokens(now: Date): Promise<number>;
}

export interface AuthStore {
  transaction<T>(fn: (tx: AuthTransaction) => Promise<T>): Promise<T>;
  findTokenByHash(tokenHash: string): Promise<AccessTokenRecord | null>;
  updateLastUsedAt(id: string, now: Date): Promise<void>;
  listActiveTokens(now: Date): Promise<AccessTokenRecord[]>;
  revokeTokenById(id: string, now: Date): Promise<boolean>;
}

export function createPrismaAuthStore(): AuthStore {
  return {
    async transaction<T>(fn: (tx: AuthTransaction) => Promise<T>): Promise<T> {
      return prisma.$transaction(async (tx) => {
        const authTx: AuthTransaction = {
          async getLastUsedCounter() {
            const state = await tx.authState.findUnique({
              where: { id: AUTH_STATE_ID },
            });
            return state?.lastUsedCounter ?? null;
          },
          async setLastUsedCounter(counter: number) {
            await tx.authState.upsert({
              where: { id: AUTH_STATE_ID },
              create: { id: AUTH_STATE_ID, lastUsedCounter: counter },
              update: { lastUsedCounter: counter },
            });
          },
          async createAccessToken(data: CreateAccessTokenInput) {
            return tx.accessToken.create({ data });
          },
          async pruneOldTokens(cutoff: Date) {
            const result = await tx.accessToken.deleteMany({
              where: {
                OR: [{ revokedAt: { lt: cutoff } }, { expiresAt: { lt: cutoff } }],
              },
            });
            return result.count;
          },
          async revokeAllActiveTokens(now: Date) {
            const result = await tx.accessToken.updateMany({
              where: { revokedAt: null },
              data: { revokedAt: now },
            });
            return result.count;
          },
        };
        return fn(authTx);
      });
    },

    async findTokenByHash(tokenHash: string): Promise<AccessTokenRecord | null> {
      return prisma.accessToken.findUnique({
        where: { tokenHash },
      });
    },

    async updateLastUsedAt(id: string, now: Date): Promise<void> {
      await prisma.accessToken.update({
        where: { id },
        data: { lastUsedAt: now },
      });
    },

    async listActiveTokens(now: Date): Promise<AccessTokenRecord[]> {
      return prisma.accessToken.findMany({
        where: {
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        orderBy: { createdAt: 'desc' },
      });
    },

    async revokeTokenById(id: string, now: Date): Promise<boolean> {
      const result = await prisma.accessToken.updateMany({
        where: { id, revokedAt: null },
        data: { revokedAt: now },
      });
      return result.count > 0;
    },
  };
}
