import * as OTPAuth from 'otpauth';
import {
  type AccessTokenRecord,
  type AuthStore,
  type AuthTransaction,
  type CreateAccessTokenInput,
} from '@/auth.repository';
import { type LinkRecord, type LinkStore, type LinkWhereInput } from '@/service';

export const TEST_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
export const BASE_TIME_MS = 1_700_000_010_000;

export function generateTotpCode(timestampMs: number, secret = TEST_TOTP_SECRET): string {
  const totp = new OTPAuth.TOTP({
    issuer: 'Link3',
    label: 'admin',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secret),
  });
  return totp.generate({ timestamp: timestampMs });
}

function matchesWhere(record: LinkRecord, where?: LinkWhereInput): boolean {
  if (!where) return true;
  if (where.id !== undefined && record.id !== where.id) return false;
  if (where.slug !== undefined && record.slug !== where.slug) return false;
  if (where.OR && where.OR.length > 0) {
    const anyMatch = where.OR.some((cond) => {
      if (cond.source?.contains !== undefined && record.source.includes(cond.source.contains)) {
        return true;
      }
      if (cond.slug?.contains !== undefined && record.slug.includes(cond.slug.contains)) {
        return true;
      }
      return false;
    });
    if (!anyMatch) return false;
  }
  return true;
}

export class InMemoryLinkStore implements LinkStore {
  links = new Map<string, LinkRecord>();
  private idSeq = 0;

  async count(args: { where?: LinkWhereInput }): Promise<number> {
    let total = 0;
    for (const record of this.links.values()) {
      if (matchesWhere(record, args.where)) {
        total += 1;
      }
    }
    return total;
  }

  async create(args: { data: { source: string; slug: string } }): Promise<LinkRecord> {
    this.idSeq += 1;
    const record: LinkRecord = {
      id: `lnk_${this.idSeq}`,
      source: args.data.source,
      slug: args.data.slug,
    };
    this.links.set(record.id, record);
    return { ...record };
  }

  async findFirst(args: {
    where: LinkWhereInput;
    select?: { source: true };
  }): Promise<{ source: string } | null> {
    for (const record of this.links.values()) {
      if (matchesWhere(record, args.where)) {
        return args.select ? { source: record.source } : { ...record };
      }
    }
    return null;
  }

  async findMany(args: {
    where?: LinkWhereInput;
    skip?: number;
    take?: number;
  }): Promise<LinkRecord[]> {
    const matched = Array.from(this.links.values()).filter((record) =>
      matchesWhere(record, args.where),
    );
    const start = args.skip ?? 0;
    const end = args.take !== undefined ? start + args.take : undefined;
    return matched.slice(start, end).map((record) => ({ ...record }));
  }

  async delete(args: { where: { id: string } }): Promise<LinkRecord> {
    const existing = this.links.get(args.where.id);
    if (!existing) {
      throw new Error(`Link ${args.where.id} not found`);
    }
    this.links.delete(args.where.id);
    return { ...existing };
  }
}

export class InMemoryAuthStore implements AuthStore {
  tokens = new Map<string, AccessTokenRecord>();
  lastUsedCounter: number | null = null;
  private idSeq = 0;
  private readonly now: () => number;

  constructor(now: () => number) {
    this.now = now;
  }

  async transaction<T>(fn: (tx: AuthTransaction) => Promise<T>): Promise<T> {
    const tokensSnapshot = new Map(
      Array.from(this.tokens.entries(), ([id, record]) => [id, { ...record }]),
    );
    const counterSnapshot = this.lastUsedCounter;
    const seqSnapshot = this.idSeq;

    const tx: AuthTransaction = {
      getLastUsedCounter: async () => this.lastUsedCounter,
      setLastUsedCounter: async (counter: number) => {
        this.lastUsedCounter = counter;
      },
      createAccessToken: async (data: CreateAccessTokenInput) => {
        this.idSeq += 1;
        const record: AccessTokenRecord = {
          id: `tok_${this.idSeq}`,
          tokenHash: data.tokenHash,
          tokenPreview: data.tokenPreview,
          label: data.label,
          expiresAt: data.expiresAt,
          lastUsedAt: null,
          revokedAt: null,
          createdAt: new Date(this.now()),
        };
        this.tokens.set(record.id, record);
        return { ...record };
      },
      pruneOldTokens: async (cutoff: Date) => {
        let count = 0;
        for (const [id, record] of this.tokens.entries()) {
          const revokedOld = record.revokedAt !== null && record.revokedAt < cutoff;
          const expiredOld = record.expiresAt !== null && record.expiresAt < cutoff;
          if (revokedOld || expiredOld) {
            this.tokens.delete(id);
            count += 1;
          }
        }
        return count;
      },
      revokeAllActiveTokens: async (now: Date) => {
        let count = 0;
        for (const record of this.tokens.values()) {
          if (record.revokedAt === null) {
            record.revokedAt = now;
            count += 1;
          }
        }
        return count;
      },
    };

    try {
      return await fn(tx);
    } catch (error) {
      this.tokens = tokensSnapshot;
      this.lastUsedCounter = counterSnapshot;
      this.idSeq = seqSnapshot;
      throw error;
    }
  }

  async findTokenByHash(tokenHash: string): Promise<AccessTokenRecord | null> {
    for (const record of this.tokens.values()) {
      if (record.tokenHash === tokenHash) {
        return { ...record };
      }
    }
    return null;
  }

  async updateLastUsedAt(id: string, now: Date): Promise<void> {
    const record = this.tokens.get(id);
    if (record) {
      record.lastUsedAt = now;
    }
  }

  async listActiveTokens(now: Date): Promise<AccessTokenRecord[]> {
    return Array.from(this.tokens.values())
      .filter(
        (record) =>
          record.revokedAt === null &&
          (record.expiresAt === null || record.expiresAt.getTime() > now.getTime()),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((record) => ({ ...record }));
  }

  async revokeTokenById(id: string, now: Date): Promise<boolean> {
    const record = this.tokens.get(id);
    if (!record || record.revokedAt !== null) {
      return false;
    }
    record.revokedAt = now;
    return true;
  }
}
