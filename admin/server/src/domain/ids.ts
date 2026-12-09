import { randomBytes, randomInt, randomUUID } from 'node:crypto';

const LAB_ID_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

/** Short, DNS-safe lab ID (used in resource names such as rg-lab-<id> and vm-<id>-s01). */
export function newLabId(): string {
  let id = '';
  for (let i = 0; i < 5; i++) id += LAB_ID_ALPHABET[randomInt(LAB_ID_ALPHABET.length)];
  return id;
}

/** Activation code handed to an attendee, e.g. 7f3a-9c1e-b204. */
export function newActivationCode(): string {
  return randomBytes(6).toString('hex').replace(/(....)(....)(....)/, '$1-$2-$3');
}

/** VM admin password meeting Azure complexity rules (upper, lower, digit, special; 24 chars). */
export function newVmPassword(): string {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '!#%*+-=?@^_'];
  const all = sets.join('');
  const chars = sets.map((s) => s[randomInt(s.length)]);
  while (chars.length < 24) chars.push(all[randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function seatName(n: number): string {
  return `s${String(n).padStart(2, '0')}`;
}

export function seatId(labId: string, n: number): string {
  return `${labId}-${seatName(n)}`;
}

export const newId = randomUUID;

export function nowIso(): string {
  return new Date().toISOString();
}
