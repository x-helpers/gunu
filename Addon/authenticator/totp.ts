// The codes of RFC 6238, as every authenticator makes them.

export interface Account {
  name: string;
  /** Base32, as sites show it. */
  key: string;
  digits: number;
  period: number;
  hash: "SHA-1" | "SHA-256" | "SHA-512";
}

export function bytesOf(key: string): Uint8Array<ArrayBuffer> {
  const clean = key.toUpperCase().replace(/[\s-]|=+$/g, "");
  if (!clean || /[^A-Z2-7]/.test(clean)) throw new Error("This is not a key. It has the letters A to Z and the digits 2 to 7.");
  const out = new Uint8Array(Math.floor((clean.length * 5) / 8));
  let bits = 0, value = 0, at = 0;
  for (const letter of clean) {
    value = ((value << 5) | "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(letter)) & 0xfff;
    bits += 5;
    if (bits >= 8) out[at++] = (value >> (bits -= 8)) & 0xff;
  }
  if (!out.length) throw new Error("This key is too short.");
  return out;
}

/** What the person pasted: a key, or the address that stands in a QR code. */
export function read(text: string, name: string): Account {
  const account: Account = { name: name.trim(), key: text.trim(), digits: 6, period: 30, hash: "SHA-1" };
  if (/^otpauth:/i.test(account.key)) {
    const url = new URL(account.key);
    if (!/^otpauth:\/\/totp\//i.test(account.key)) throw new Error("Only codes that change with the time work here.");
    const label = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    account.name ||= label || url.searchParams.get("issuer") || "";
    account.key = url.searchParams.get("secret") ?? "";
    account.digits = Number(url.searchParams.get("digits") ?? 6);
    account.period = Number(url.searchParams.get("period") ?? 30);
    const hash = (url.searchParams.get("algorithm") ?? "SHA1").toUpperCase().replace(/^SHA-?/, "SHA-");
    if (!/^SHA-(1|256|512)$/.test(hash) || !(account.digits >= 6 && account.digits <= 8) || !(account.period >= 5 && account.period <= 300)) {
      throw new Error("This kind of code is not known here.");
    }
    account.hash = hash as Account["hash"];
  }
  bytesOf(account.key);
  account.name ||= "Account";
  return account;
}

export async function code(account: Account, now: number): Promise<string> {
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(Math.floor(now / 1000 / account.period)));
  const key = await crypto.subtle.importKey("raw", bytesOf(account.key), { name: "HMAC", hash: account.hash }, false, ["sign"]);
  const mac = new DataView(await crypto.subtle.sign("HMAC", key, counter.buffer));
  const at = mac.getUint8(mac.byteLength - 1) & 15;
  const number = (mac.getUint32(at) & 0x7fffffff) % 10 ** account.digits;
  return String(number).padStart(account.digits, "0");
}
