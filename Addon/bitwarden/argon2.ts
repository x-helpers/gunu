// Argon2id of RFC 9106, for the accounts that use it: the engine only has PBKDF2.
// Numbers of 64 bits are two of 32, the lower one first.

const IV = [
  0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n,
];
const ORDER = [
  "0123456789abcdef", "ea489fd61c02b753", "b8c052fdae367194", "7931dcbe265a40f8", "905724afe1bc683d",
  "2c6a0b834d75fe19", "c51fed4a0763928b", "db7ec13950f4862a", "6fe9b308c2d714a5", "a2847615fb9e3cd0",
].map((row) => [...row].map((n) => parseInt(n, 16)));
const ALL = 0xffffffffffffffffn;

/** Blake2b without a key. Slow and short: it only runs a few times. */
export function blake2b(input: Uint8Array, length: number): Uint8Array {
  const h = [...IV];
  h[0] = h[0]! ^ 0x01010000n ^ BigInt(length);
  const blocks = Math.max(1, Math.ceil(input.length / 128));
  const padded = new Uint8Array(blocks * 128);
  padded.set(input);
  const view = new DataView(padded.buffer);
  const v: bigint[] = new Array(16);
  const turn = (n: bigint, by: bigint) => ((n >> by) | (n << (64n - by))) & ALL;
  const mix = (a: number, b: number, c: number, d: number, x: bigint, y: bigint) => {
    v[a] = (v[a]! + v[b]! + x) & ALL;
    v[d] = turn(v[d]! ^ v[a]!, 32n);
    v[c] = (v[c]! + v[d]!) & ALL;
    v[b] = turn(v[b]! ^ v[c]!, 24n);
    v[a] = (v[a]! + v[b]! + y) & ALL;
    v[d] = turn(v[d]! ^ v[a]!, 16n);
    v[c] = (v[c]! + v[d]!) & ALL;
    v[b] = turn(v[b]! ^ v[c]!, 63n);
  };
  for (let block = 0; block < blocks; block++) {
    const last = block === blocks - 1;
    const m = Array.from({ length: 16 }, (_, i) => view.getBigUint64(block * 128 + i * 8, true));
    for (let i = 0; i < 8; i++) [v[i], v[i + 8]] = [h[i]!, IV[i]!];
    v[12] = v[12]! ^ BigInt(last ? input.length : (block + 1) * 128);
    if (last) v[14] = v[14]! ^ ALL;
    for (let round = 0; round < 12; round++) {
      const s = ORDER[round % 10]!.map((i) => m[i]!);
      for (let i = 0; i < 4; i++) mix(i, 4 + i, 8 + i, 12 + i, s[2 * i]!, s[2 * i + 1]!);
      for (let i = 0; i < 4; i++) mix(i, 4 + ((i + 1) % 4), 8 + ((i + 2) % 4), 12 + ((i + 3) % 4), s[8 + 2 * i]!, s[9 + 2 * i]!);
    }
    for (let i = 0; i < 8; i++) h[i] = h[i]! ^ v[i]! ^ v[i + 8]!;
  }
  const out = new DataView(new ArrayBuffer(64));
  h.forEach((n, i) => out.setBigUint64(i * 8, n, true));
  return new Uint8Array(out.buffer, 0, length).slice();
}

/** The same for any length (H' in the RFC). */
function long(input: Uint8Array, length: number): Uint8Array {
  const start = join(int(length), input);
  if (length <= 64) return blake2b(start, length);
  const out = new Uint8Array(length);
  let part = blake2b(start, 64);
  let at = 0;
  for (; length - at > 64; at += 32) {
    out.set(part.subarray(0, 32), at);
    const left = length - at - 32;
    part = blake2b(part, Math.min(64, left));
  }
  out.set(part, at);
  return out;
}

function int(n: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n, true);
  return out;
}

function join(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The upper 32 bits of a product. */
function high(a: number, b: number): number {
  const al = a & 0xffff, ah = a >>> 16, bl = b & 0xffff, bh = b >>> 16;
  const low = al * bl, one = ah * bl + (low >>> 16), two = al * bh + (one & 0xffff);
  return (ah * bh + Math.floor(one / 65536) + (two >>> 16)) >>> 0;
}

const R = new Uint32Array(256);

/** a = a + b + 2 * low(a) * low(b); d = (d ^ a) turned to the right by `by`. */
function step(a: number, b: number, d: number, by: number): void {
  const al = R[a]!, bl = R[b]!;
  const ml = Math.imul(al, bl) >>> 0, mh = high(al, bl);
  const low = al + bl + ml * 2;
  const h = (R[a + 1]! + R[b + 1]! + mh * 2 + Math.floor(low / 4294967296)) >>> 0;
  R[a] = low;
  R[a + 1] = h;
  const xl = R[d]! ^ (low >>> 0), xh = R[d + 1]! ^ h;
  if (by === 32) {
    R[d] = xh;
    R[d + 1] = xl;
  } else if (by === 63) {
    R[d] = (xl << 1) | (xh >>> 31);
    R[d + 1] = (xh << 1) | (xl >>> 31);
  } else {
    R[d] = (xl >>> by) | (xh << (32 - by));
    R[d + 1] = (xh >>> by) | (xl << (32 - by));
  }
}

function mix(a: number, b: number, c: number, d: number): void {
  step(a, b, d, 32);
  step(c, d, b, 24);
  step(a, b, d, 16);
  step(c, d, b, 63);
}

function permute(at: (i: number) => number): void {
  const p = PLACES;
  for (let i = 0; i < 16; i++) p[i] = at(i) * 2;
  mix(p[0]!, p[4]!, p[8]!, p[12]!);
  mix(p[1]!, p[5]!, p[9]!, p[13]!);
  mix(p[2]!, p[6]!, p[10]!, p[14]!);
  mix(p[3]!, p[7]!, p[11]!, p[15]!);
  mix(p[0]!, p[5]!, p[10]!, p[15]!);
  mix(p[1]!, p[6]!, p[11]!, p[12]!);
  mix(p[2]!, p[7]!, p[8]!, p[13]!);
  mix(p[3]!, p[4]!, p[9]!, p[14]!);
}
const PLACES = new Uint32Array(16);

/** Fills the block `to` from two others. `keep`: mixed with what was there. Places count in blocks. */
function fill(memory: Uint32Array, one: number, two: number, to: number, keep: boolean): void {
  const [x, y, z] = [one * 256, two * 256, to * 256];
  for (let i = 0; i < 256; i++) R[i] = memory[x + i]! ^ memory[y + i]!;
  for (let row = 0; row < 8; row++) permute((i) => row * 16 + i);
  for (let column = 0; column < 8; column++) permute((i) => (i >> 1) * 16 + column * 2 + (i & 1));
  for (let i = 0; i < 256; i++) {
    const value = R[i]! ^ memory[x + i]! ^ memory[y + i]!;
    memory[z + i] = keep ? memory[z + i]! ^ value : value;
  }
}

/** `memory` in KiB. The answer has 32 bytes. */
export function argon2id(password: Uint8Array, salt: Uint8Array, passes: number, memory: number, lanes: number): Uint8Array {
  const start = blake2b(
    join(...[lanes, 32, memory, passes, 0x13, 2, password.length].map(int), password, int(salt.length), salt, int(0), int(0)),
    64,
  );
  const segment = Math.floor(memory / (4 * lanes)), lane = segment * 4, blocks = lane * lanes;
  // Three more at the end: nothing but zeros, the input of the addresses, and the addresses.
  const all = new Uint32Array((blocks + 3) * 256);
  const [zero, input, addresses] = [blocks, blocks + 1, blocks + 2];
  for (let l = 0; l < lanes; l++) {
    for (let i = 0; i < 2; i++) all.set(new Uint32Array(long(join(start, int(i), int(l)), 1024).buffer), (l * lane + i) * 256);
  }
  for (let pass = 0; pass < passes; pass++) {
    for (let slice = 0; slice < 4; slice++) {
      const fixed = pass === 0 && slice < 2;
      for (let l = 0; l < lanes; l++) {
        const at = input * 256;
        if (fixed) {
          all.fill(0, at, at + 256);
          [pass, l, slice, blocks, passes, 2].forEach((n, i) => (all[at + i * 2] = n));
        }
        const next = () => {
          all[at + 12]!++;
          fill(all, zero, input, addresses, false);
          fill(all, zero, addresses, addresses, false);
        };
        const first = pass === 0 && slice === 0 ? 2 : 0;
        if (fixed && first) next();
        for (let i = first; i < segment; i++) {
          const place = slice * segment + i;
          const here = l * lane + place, before = l * lane + (place + lane - 1) % lane;
          if (fixed && i % 128 === 0) next();
          const from = fixed ? addresses * 256 + (i % 128) * 2 : before * 256;
          const j1 = all[from]!, j2 = all[from + 1]!;
          const other = pass === 0 && slice === 0 ? l : j2 % lanes;
          const done = pass === 0 ? slice * segment : lane - segment;
          const area = other === l ? done + i - 1 : done - (i === 0 ? 1 : 0);
          const back = area - 1 - high(area, high(j1, j1));
          const begin = pass === 0 || slice === 3 ? 0 : (slice + 1) * segment;
          fill(all, before, other * lane + (begin + back) % lane, here, pass > 0);
        }
      }
    }
  }
  const last = new Uint32Array(256);
  for (let l = 0; l < lanes; l++) {
    const at = (l * lane + lane - 1) * 256;
    for (let i = 0; i < 256; i++) last[i] = last[i]! ^ all[at + i]!;
  }
  all.fill(0);
  return long(new Uint8Array(last.buffer), 32);
}
