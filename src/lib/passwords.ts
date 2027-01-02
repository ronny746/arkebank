import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
// No 0/o, 1/l/i: these get read out over the phone.
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Three groups of four, about 59 bits: too many to guess, short enough to type. */
export const newPassword = () =>
  Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-');

/** Changes whenever a user must be signed out everywhere. */
export const newSessionKey = () => randomBytes(16).toString('hex');

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt, 32)).toString('hex')}`;
}

export async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(':').map((part) => Buffer.from(part || '', 'hex'));
  // scrypt is slow on purpose, so never feed it an unbounded input.
  if (!salt?.length || hash?.length !== 32 || password.length > 200) return false;
  return timingSafeEqual(await derive(password, salt, 32), hash);
}
