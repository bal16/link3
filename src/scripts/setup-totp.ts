import * as OTPAuth from 'otpauth';
import { renderUnicodeCompact } from 'uqr';

const secret = new OTPAuth.Secret({ size: 20 });
const totp = new OTPAuth.TOTP({
  issuer: 'Link3',
  label: 'admin',
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
  secret,
});

const uri = totp.toString();

console.log('Add the following to your .env file:\n');
console.log(`TOTP_SECRET=${secret.base32}\n`);
console.log('OTPAuth URI:\n');
console.log(`${uri}\n`);
console.log('Scan this QR code with your authenticator app:\n');
console.log(renderUnicodeCompact(uri));
