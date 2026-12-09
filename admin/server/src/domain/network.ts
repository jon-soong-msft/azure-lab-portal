// IPv4 helpers for carving one /24 lab subnet per lab out of the platform's lab address pool.

function toInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) throw new Error(`Invalid IPv4 address: ${ip}`);
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

function toIp(n: number): string {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

export function parseCidr(cidr: string): { base: number; bits: number } {
  const [ip, bitsText] = cidr.split('/');
  const bits = Number(bitsText);
  if (!Number.isInteger(bits) || bits < 8 || bits > 30) throw new Error(`Invalid CIDR: ${cidr}`);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return { base: (toInt(ip) & mask) >>> 0, bits };
}

/** First /24 in the pool not already used by another lab. */
export function allocateLabSubnet(pool: string, used: string[]): string {
  const { base, bits } = parseCidr(pool);
  if (bits > 24) throw new Error(`Lab subnet pool ${pool} is smaller than a /24`);
  const taken = new Set(used.map((u) => parseCidr(u).base));
  const count = 2 ** (24 - bits);
  for (let i = 0; i < count; i++) {
    const candidate = (base + i * 256) >>> 0;
    if (!taken.has(candidate)) return `${toIp(candidate)}/24`;
  }
  throw new Error(`No free /24 left in the lab subnet pool ${pool}; delete old labs or enlarge the pool.`);
}

export function freeLabSubnets(pool: string, used: string[]): number {
  const { bits } = parseCidr(pool);
  return 2 ** (24 - bits) - new Set(used).size;
}

/** Seat n (1-based) gets host .(10 + n) in its lab subnet. Azure reserves .0-.3 and .255. */
export function seatIp(subnetPrefix: string, n: number): string {
  if (n < 1 || n > 240) throw new Error(`Seat number ${n} is outside 1-240`);
  const { base } = parseCidr(subnetPrefix);
  return toIp(base + 10 + n);
}
