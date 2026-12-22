import { pbkdf2Sync, randomBytes } from 'node:crypto';

if (!process.stdin.isTTY || !process.stdin.setRawMode) {
  console.error('Run this in an interactive terminal; do not pass the password as a command argument.');
  process.exit(1);
}
function readHidden(prompt) {
  return new Promise((resolve) => {
    const input = process.stdin;
    let value = '';
    process.stdout.write(prompt);
    input.setRawMode(true);
    input.resume();
    const onData = (buf) => {
      for (const ch of buf.toString('utf8')) {
        if (ch === '\u0003') { input.setRawMode(false); process.stdout.write('\n'); process.exit(130); }
        if (ch === '\r' || ch === '\n') {
          input.off('data', onData); input.setRawMode(false); process.stdout.write('\n'); resolve(value); return;
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    };
    input.on('data', onData);
  });
}
const password = await readHidden('New admin password (hidden): ');
if (password.length < 14) {
  console.error('Use at least 14 characters.');
  process.exit(1);
}
const salt = randomBytes(16);
const digest = pbkdf2Sync(password, salt, 310000, 32, 'sha256');
console.log('ADMIN_PASSWORD_HASH (treat as secret; do not screenshot/share):');
console.log(`pbkdf2-sha256$310000$${salt.toString('base64url')}$${digest.toString('base64url')}`);
