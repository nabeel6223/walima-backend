import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
const derive = promisify(scrypt);
export const hashToken = value => createHash('sha256').update(value).digest('hex');
export const validPasswordHash = hash => typeof hash === 'string' && /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(hash);
export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) throw new Error('Use an admin password between 12 and 256 characters.');
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 64);
  return `scrypt$${salt}$${key.toString('hex')}`;
}
export async function verifyPassword(password, hash) {
  if (!validPasswordHash(hash) || typeof password !== 'string' || password.length > 256) return false;
  const [, salt, expected] = hash.split('$');
  return timingSafeEqual(await derive(password, salt, 64), Buffer.from(expected, 'hex'));
}
