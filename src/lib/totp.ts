import * as OTPAuth from 'otpauth';

export class TotpNotConfiguredError extends Error {
  constructor(message = 'TOTP authentication is not configured') {
    super(message);
    this.name = 'TotpNotConfiguredError';
  }
}

export class InvalidTotpError extends Error {
  constructor(message = 'Invalid or expired TOTP code') {
    super(message);
    this.name = 'InvalidTotpError';
  }
}

export const TOTP_CONFIG = {
  issuer: 'Link3',
  label: 'admin',
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
} as const;

export function createTotp(rawSecret: string | undefined): OTPAuth.TOTP {
  const trimmed = rawSecret?.trim();
  if (!trimmed) {
    throw new TotpNotConfiguredError();
  }

  let secret: OTPAuth.Secret;
  try {
    secret = OTPAuth.Secret.fromBase32(trimmed);
  } catch {
    throw new TotpNotConfiguredError('Invalid TOTP_SECRET configuration');
  }

  return new OTPAuth.TOTP({
    ...TOTP_CONFIG,
    secret,
  });
}

export function verifyTotpCode(params: {
  secret: string | undefined;
  code: string;
  timestamp: number;
  lastUsedCounter: number | null;
}): number {
  const totp = createTotp(params.secret);
  const delta = totp.validate({
    token: params.code,
    timestamp: params.timestamp,
    window: 1,
    afterCounter: params.lastUsedCounter,
  });

  if (delta === null) {
    throw new InvalidTotpError();
  }

  return totp.counter({ timestamp: params.timestamp }) + delta;
}

export function generateTotpSetup(): { secret: string; uri: string } {
  const secret = new OTPAuth.Secret({ size: 20 });
  const totp = new OTPAuth.TOTP({
    ...TOTP_CONFIG,
    secret,
  });

  return {
    secret: secret.base32,
    uri: totp.toString(),
  };
}
