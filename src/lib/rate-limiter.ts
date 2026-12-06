const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_WINDOW_MS = 15 * 60 * 1000;

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds?: number;
}

export interface RateLimiter {
  check(key: string): RateLimitResult;
  recordFailure(key: string): void;
  reset(key: string): void;
}

export function createRateLimiter(options?: {
  maxAttempts?: number;
  windowMs?: number;
  now?: () => number;
}): RateLimiter {
  const attempts = new Map<string, number[]>();
  const maxAttempts = options?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const windowMs = options?.windowMs ?? DEFAULT_WINDOW_MS;
  const now = options?.now ?? (() => Date.now());

  function getRecentAttempts(key: string, currentMs: number): number[] {
    const entries = attempts.get(key);
    if (!entries) return [];

    const cutoff = currentMs - windowMs;
    const recent = entries.filter((ts) => ts > cutoff);
    if (recent.length === 0) {
      attempts.delete(key);
    } else if (recent.length !== entries.length) {
      attempts.set(key, recent);
    }
    return recent;
  }

  return {
    check(key: string): RateLimitResult {
      const currentMs = now();
      const recent = getRecentAttempts(key, currentMs);
      if (recent.length >= maxAttempts) {
        const oldest = recent[0];
        const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - currentMs) / 1000));
        return { allowed: false, retryAfterSeconds };
      }
      return { allowed: true };
    },

    recordFailure(key: string): void {
      const currentMs = now();
      const recent = getRecentAttempts(key, currentMs);
      recent.push(currentMs);
      attempts.set(key, recent);
    },

    reset(key: string): void {
      attempts.delete(key);
    },
  };
}
