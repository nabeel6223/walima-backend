import { emitKeypressEvents } from 'node:readline';
import { hashPassword } from '../src/admin-auth.js';
if (!process.stdin.isTTY || !process.stdin.setRawMode) throw new Error('Run npm run admin:password in an interactive terminal.');
emitKeypressEvents(process.stdin);
process.stdin.setRawMode(true);
process.stdin.resume();
process.stdout.write('New admin password (12–256 characters; hidden): ');
let password = '';
process.stdin.on('keypress', async (text, key = {}) => {
  if (key.ctrl && key.name === 'c') { process.stdin.setRawMode(false); process.exit(130); }
  if (key.name === 'return') {
    process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.removeAllListeners('keypress');
    try { console.log(`\nCopy this line into the backend .env:\nADMIN_PASSWORD_HASH=${await hashPassword(password)}`); }
    catch (error) { console.error(`\n${error.message}`); process.exitCode = 1; }
    password = ''; return;
  }
  if (key.name === 'backspace') { password = [...password].slice(0, -1).join(''); return; }
  if (text && !key.ctrl && !key.meta && !/[\x00-\x1f\x7f]/.test(text) && password.length + text.length <= 256) password += text;
});
