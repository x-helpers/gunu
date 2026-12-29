// The parts of the Bitwarden servers that signing in and reading the vault need.
import type { Kdf } from "./crypto.ts";

/** `com`, `eu`, or the address of an own server, which also has to be in `hosts` of the manifest. */
export type Server = string;

const NEW_DEVICE = /new device verification required/i;

function addresses(server: Server): { identity: string; api: string } {
  if (server === "com" || server === "eu") return { identity: `https://identity.bitwarden.${server}`, api: `https://api.bitwarden.${server}` };
  return { identity: `${server}/identity`, api: `${server}/api` };
}

/** Which device this is. The server lists it under this name in the account. */
export interface Device {
  id: string;
}

// The servers only know the programs of Bitwarden. These say how we talk, and the name says who we are.
const HEADERS = {
  Accept: "application/json",
  "Bitwarden-Client-Name": "browser",
  "Bitwarden-Client-Version": "2026.11.2",
  "Device-Type": "14",
};

export class ServerError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** The answers name their fields with a small or a capital first letter, depending on the server. */
export function field(from: any, name: string): any {
  if (from === null || typeof from !== "object") return undefined;
  return from[name] ?? from[name[0]!.toUpperCase() + name.slice(1)];
}

async function ask(url: string, options: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; body: any }> {
  let answer;
  try {
    answer = await xgn.fetch(url, { ...options, headers: { ...HEADERS, ...options.headers } });
  } catch (error) {
    const why = (error as Error).message;
    if (why.includes("manifest")) throw new Error("This add-on may only ask bitwarden.com and bitwarden.eu. For your own server, add its name to “hosts” in manifest.json and install the add-on again.");
    throw new Error(`The server can't be reached: ${why}.`);
  }
  let body = null;
  try {
    body = await answer.json();
  } catch {
    // An empty answer, or a page of something between us and the server.
  }
  return { status: answer.status, body };
}

function failure({ status, body }: { status: number; body: any }): ServerError {
  const said = field(field(body, "errorModel"), "message") ?? field(body, "message") ?? field(body, "error_description");
  if (status === 429) return new ServerError("The server had too many tries. Wait a minute.", status);
  return new ServerError(typeof said === "string" && said ? said : `The server answered with an error (${status}).`, status);
}

const json = (body: unknown) => ({ method: "POST", headers: { "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify(body) });
const form = (body: Record<string, string>) => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded; charset=utf-8" },
  body: new URLSearchParams(body).toString(),
});

export async function prelogin(server: Server, email: string): Promise<{ kdf: Kdf; salt: string }> {
  const { identity } = addresses(server);
  let answer = await ask(`${identity}/accounts/prelogin/password`, json({ email }));
  // Older servers of one's own.
  if (answer.status === 404) answer = await ask(`${identity}/accounts/prelogin`, json({ email }));
  if (answer.status !== 200) throw failure(answer);
  const settings = field(answer.body, "kdfSettings");
  const read = (now: string, before: string) => Number(field(settings, now) ?? field(answer.body, before) ?? 0);
  const salt = field(answer.body, "salt");
  return {
    kdf: { type: read("kdfType", "kdf"), iterations: read("iterations", "kdfIterations"), memory: read("memory", "kdfMemory"), parallelism: read("parallelism", "kdfParallelism") },
    salt: typeof salt === "string" && salt ? salt : email,
  };
}

export interface Tokens {
  access: string;
  refresh: string;
}

/** What the server wants besides the password. */
export type Second = { kind: "twoFactor"; provider: number } | { kind: "device" };

export type Answer = { tokens: Tokens; key: string } | { needs: Second } | { needs: "unknown" };

/** Kinds of the second step that work here: a code of an app, of a mail, and of a YubiKey. */
const KNOWN_SECOND = [0, 1, 3];

export async function signIn(server: Server, device: Device, email: string, hash: string, second?: { second: Second; code: string }): Promise<Answer> {
  const body: Record<string, string> = {
    scope: "api offline_access",
    client_id: "browser",
    grant_type: "password",
    deviceType: HEADERS["Device-Type"],
    deviceIdentifier: device.id,
    deviceName: "gunu add-on",
    username: email,
    password: hash,
  };
  if (second?.second.kind === "device") body.newDeviceOtp = second.code;
  else if (second) Object.assign(body, { twoFactorToken: second.code, twoFactorProvider: String((second.second as { provider: number }).provider), twoFactorRemember: "0" });
  const answer = await ask(`${addresses(server).identity}/connect/token`, form(body));
  if (answer.status === 200) {
    const unlock = field(field(answer.body, "userDecryptionOptions"), "masterPasswordUnlock");
    const key = field(unlock, "masterKeyEncryptedUserKey") ?? field(unlock, "masterKeyWrappedUserKey") ?? field(answer.body, "key");
    if (typeof key !== "string") throw new Error("This account opens without a master password. That doesn't work here yet.");
    return { tokens: { access: answer.body.access_token, refresh: answer.body.refresh_token ?? "" }, key };
  }
  // After a wrong code the answer has the list again.
  const providers = Object.keys(field(answer.body, "twoFactorProviders2") ?? {}).map(Number);
  if (providers.length && !second) {
    const provider = KNOWN_SECOND.find((known) => providers.includes(known));
    return { needs: provider === undefined ? "unknown" : { kind: "twoFactor", provider } };
  }
  const error = failure(answer);
  if (NEW_DEVICE.test(error.message) && !second) return { needs: { kind: "device" } };
  if (field(answer.body, "ssoOrganizationIdentifier")) throw new Error("This account signs in through its company (SSO). That doesn't work here.");
  throw error;
}

export async function mailCode(server: Server, device: Device, email: string, hash: string): Promise<void> {
  const answer = await ask(`${addresses(server).api}/two-factor/send-email-login`, json({ email, masterPasswordHash: hash, deviceIdentifier: device.id }));
  if (answer.status >= 300) throw failure(answer);
}

export async function renew(server: Server, refresh: string): Promise<Tokens> {
  const answer = await ask(`${addresses(server).identity}/connect/token`, form({ grant_type: "refresh_token", client_id: "browser", refresh_token: refresh }));
  if (answer.status !== 200) throw failure(answer);
  return { access: answer.body.access_token, refresh: answer.body.refresh_token ?? refresh };
}

export async function readVault(server: Server, access: string): Promise<any> {
  const answer = await ask(`${addresses(server).api}/sync?excludeDomains=true`, { headers: { Authorization: `Bearer ${access}` } });
  if (answer.status !== 200 || !answer.body) throw failure(answer);
  return answer.body;
}
