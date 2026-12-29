// How Bitwarden encrypts: https://bitwarden.com/help/bitwarden-security-white-paper/
import { argon2id } from "./argon2.ts";

type Bytes = Uint8Array<ArrayBuffer>;

/** How the master password becomes a key. The server says it before anybody has signed in. */
export interface Kdf {
  /** 0: PBKDF2, 1: Argon2id. */
  type: number;
  iterations: number;
  /** In MiB. */
  memory: number;
  parallelism: number;
}

export const utf8 = (text: string): Bytes => new TextEncoder().encode(text);

export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

export function fromBase64(text: string): Bytes {
  return Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
}

async function pbkdf2(secret: Bytes, salt: Bytes, iterations: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", secret, "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
}

async function hmac(key: Bytes, data: Bytes): Promise<Bytes> {
  const imported = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", imported, data));
}

/** A server that asks for less than this wants a hash that is easy to guess from. */
export function checkKdf(kdf: Kdf): void {
  const within = (n: number, least: number, most: number) => Number.isInteger(n) && n >= least && n <= most;
  const good = kdf.type === 0
    ? within(kdf.iterations, 5000, 5_000_000)
    : kdf.type === 1 && within(kdf.iterations, 2, 10) && within(kdf.memory, 16, 1024) && within(kdf.parallelism, 1, 16);
  if (!good) throw new Error("The server asks for the password in a way that is not safe. Nothing was sent.");
}

export async function masterKey(password: string, salt: string, kdf: Kdf): Promise<Bytes> {
  checkKdf(kdf);
  if (kdf.type === 0) return pbkdf2(utf8(password), utf8(salt), kdf.iterations);
  const hashed = new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(salt)));
  return new Uint8Array(argon2id(utf8(password), hashed, kdf.iterations, kdf.memory * 1024, kdf.parallelism));
}

/** What the server gets in place of the master password. */
export async function passwordHash(master: Bytes, password: string): Promise<string> {
  return toBase64(await pbkdf2(master, utf8(password), 1));
}

/** The key that opens the key of the account: HKDF of SHA-256 without its first step. */
export async function stretch(master: Bytes): Promise<Bytes> {
  const out = new Uint8Array(64);
  out.set(await hmac(master, utf8("enc\x01")), 0);
  out.set(await hmac(master, utf8("mac\x01")), 32);
  return out;
}

/** An encrypted text can't be read: another key, damaged, or a newer kind than the ones here. */
export class Unreadable extends Error {}

/** Opens `2.iv|data|mac`: AES-256-CBC, and HMAC-SHA256 over it. Nothing without a MAC is taken. */
export async function open(text: string, key: Bytes): Promise<Bytes> {
  const parts = text.startsWith("2.") ? text.slice(2).split("|") : [];
  if (parts.length !== 3 || key.length !== 64) throw new Unreadable("This is encrypted in a way that is not known here.");
  const [iv, data, mac] = parts.map(fromBase64) as [Bytes, Bytes, Bytes];
  const signed = new Uint8Array(iv.length + data.length);
  signed.set(iv);
  signed.set(data, iv.length);
  const check = await crypto.subtle.importKey("raw", key.slice(32), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  if (!(await crypto.subtle.verify("HMAC", check, mac, signed))) throw new Unreadable("The key does not fit.");
  const aes = await crypto.subtle.importKey("raw", key.slice(0, 32), "AES-CBC", false, ["decrypt"]);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv }, aes, data));
}

export async function openText(text: string, key: Bytes): Promise<string> {
  return new TextDecoder().decode(await open(text, key));
}

export async function seal(text: string, key: Bytes): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(16));
  const aes = await crypto.subtle.importKey("raw", key.slice(0, 32), "AES-CBC", false, ["encrypt"]);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv }, aes, utf8(text)));
  const signed = new Uint8Array(iv.length + data.length);
  signed.set(iv);
  signed.set(data, iv.length);
  return `2.${toBase64(iv)}|${toBase64(data)}|${toBase64(await hmac(key.slice(32), signed))}`;
}

/** The key of an organization, which was encrypted for the RSA key of the account. */
export async function openForMe(text: string, privateKey: Bytes): Promise<Bytes> {
  const hash = text.startsWith("4.") ? "SHA-1" : text.startsWith("3.") ? "SHA-256" : "";
  if (!hash) throw new Unreadable("This key is of a kind that is not known here.");
  const key = await crypto.subtle.importKey("pkcs8", privateKey, { name: "RSA-OAEP", hash }, false, ["decrypt"]);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "RSA-OAEP" }, key, fromBase64(text.slice(2))));
}
