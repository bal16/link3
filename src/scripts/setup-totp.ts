import { renderUnicodeCompact } from 'uqr';
import { generateTotpSetup } from '../lib/totp';

const { secret, uri } = generateTotpSetup();

console.log('Add the following to your .env file:\n');
console.log(`TOTP_SECRET=${secret}\n`);
console.log('OTPAuth URI:\n');
console.log(`${uri}\n`);
console.log('Scan this QR code with your authenticator app:\n');
console.log(renderUnicodeCompact(uri));
