// What is kept, and where:
// * on the disk (`xgn.storage`): who signed in, the key of the account as the server has it (encrypted with the
//   master password), and the token for new answers, encrypted with that key;
// * in the memory of the browser (`xgn.session`), until the vault locks: the open key, the names, user names and
//   addresses of the logins, and their passwords, still encrypted;
// * nowhere: the master password.
import { type Kdf, fromBase64, masterKey, open, openForMe, openText, passwordHash, seal, stretch, toBase64, Unreadable } from "./crypto.ts";
import * as server from "./server.ts";
import { field, type Second, ServerError } from "./server.ts";

interface Account {
  server: server.Server;
  email: string;
  salt: string;
  kdf: Kdf;
  /** Opens with the master password. */
  key: string;
  /** Opens with `key`. */
  refresh: string;
}

export interface Login {
  id: string;
  name: string;
  user: string;
  /** With the way to compare each: see `matches`. */
  uris: [uri: string, match: number | null][];
  favorite: boolean;
  /** Ask for the master password each time. */
  asks: boolean;
  hasPassword: boolean;
  hasCode: boolean;
  /** An organization lets people fill it, and not see it. */
  hidden: boolean;
}

/** Still encrypted: the key of the item, its organization, the password and the key of its codes. */
type Secret = [key: string | null, organization: string | null, password: string | null, code: string | null];

export interface Vault {
  logins: Login[];
  /** Logins that are encrypted in a way that is not known here. */
  unreadable: number;
  synced: number;
}

export const account = (): Promise<Account | undefined> => xgn.storage.get("account");

async function device(): Promise<server.Device> {
  let id: string | undefined = await xgn.storage.get("device");
  if (!id) await xgn.storage.set("device", (id = crypto.randomUUID()));
  return { id };
}

/** Minutes without use until the vault locks. 0: when the browser closes. */
export const lockAfter = async (): Promise<number> => (await xgn.storage.get("lockAfter")) ?? 15;

export async function setLockAfter(minutes: number): Promise<void> {
  await xgn.storage.set("lockAfter", minutes);
  if (await xgn.session.get("key")) await xgn.session.rest(minutes);
}

export class SignIn {
  private hash = "";
  private stretched = new Uint8Array(0);
  private kdf!: Kdf;
  private salt = "";
  private second?: Second;
  readonly email: string;

  constructor(readonly at: server.Server, email: string) {
    this.email = email.trim().toLowerCase();
  }

  /** What else is needed, or nothing when the vault is open. */
  async start(password: string): Promise<Second | undefined> {
    ({ kdf: this.kdf, salt: this.salt } = await server.prelogin(this.at, this.email));
    const master = await masterKey(password, this.salt, this.kdf);
    this.hash = await passwordHash(master, password);
    this.stretched = await stretch(master);
    return this.go();
  }

  /** The same with the code that was asked for. */
  code(code: string): Promise<Second | undefined> {
    return this.go(code.replace(/\s/g, ""));
  }

  private async go(code?: string): Promise<Second | undefined> {
    const me = await device();
    const answer = await server.signIn(this.at, me, this.email, this.hash, code && this.second ? { second: this.second, code } : undefined);
    if ("needs" in answer) {
      if (answer.needs === "unknown") throw new Error("The second step of this account doesn't work here. Codes of an app, codes by mail and YubiKeys do: add one of them in your Bitwarden account.");
      this.second = answer.needs;
      if (answer.needs.kind === "twoFactor" && answer.needs.provider === 1) await server.mailCode(this.at, me, this.email, this.hash);
      return this.second;
    }
    const key = await open(answer.key, this.stretched);
    // What an account before had in memory goes first.
    await xgn.session.clear();
    await xgn.storage.set("account", {
      server: this.at, email: this.email, salt: this.salt, kdf: this.kdf, key: answer.key, refresh: await seal(answer.tokens.refresh, key),
    } satisfies Account);
    await load(this.at, answer.tokens.access, key);
    this.hash = "";
    this.stretched.fill(0);
    return undefined;
  }
}

export async function lock(): Promise<void> {
  await xgn.session.clear();
}

export async function signOut(): Promise<void> {
  await xgn.session.clear();
  await xgn.storage.remove("account");
}

async function keyWith(password: string): Promise<Uint8Array<ArrayBuffer>> {
  const me = await account();
  if (!me) throw new Error("Sign in first.");
  try {
    return await open(me.key, await stretch(await masterKey(password, me.salt, me.kdf)));
  } catch (error) {
    throw error instanceof Unreadable ? new Error("This is not the master password.") : error;
  }
}

/** Whether this is the master password. Nothing is asked from the server. */
export async function check(password: string): Promise<void> {
  await keyWith(password);
}

export async function unlock(password: string): Promise<void> {
  await renewAndLoad(await keyWith(password));
}

/** Asks the server for the vault again. */
export async function sync(): Promise<void> {
  const key: string | undefined = await xgn.session.get("key");
  if (key) await renewAndLoad(fromBase64(key));
}

async function renewAndLoad(key: Uint8Array<ArrayBuffer>): Promise<void> {
  const me = await account();
  if (!me) return;
  let tokens;
  try {
    tokens = await server.renew(me.server, await openText(me.refresh, key));
  } catch (error) {
    if (error instanceof ServerError && (error.status === 400 || error.status === 401)) throw new Error("The server has ended this sign-in, for example after a new password. Sign in again.");
    throw error;
  }
  await xgn.storage.set("account", { ...me, refresh: await seal(tokens.refresh, key) });
  await load(me.server, tokens.access, key);
}

async function load(at: server.Server, access: string, key: Uint8Array<ArrayBuffer>): Promise<void> {
  const all = await server.readVault(at, access);
  const { logins, secrets, organizations, unreadable } = await read(all, key);
  const vault: Vault = { logins, unreadable, synced: Date.now() };
  await xgn.session.set("vault", vault);
  await xgn.session.set("secrets", secrets);
  await xgn.session.set("organizations", organizations);
  await xgn.session.set("key", toBase64(key));
  await xgn.session.rest(await lockAfter());
}

/** Reads the answer of the server. */
export async function read(all: any, key: Uint8Array<ArrayBuffer>) {
  const profile = field(all, "profile");
  const organizations: Record<string, string> = {};
  const theirs: any[] = field(profile, "organizations") ?? [];
  if (theirs.length) {
    try {
      const wrapped = field(field(field(profile, "accountKeys"), "publicKeyEncryptionKeyPair"), "wrappedPrivateKey") ?? field(profile, "privateKey");
      const privateKey = await open(wrapped, key);
      for (const one of theirs) {
        // A key that doesn't open leaves out the logins of that organization, and they are counted.
        const opened = await openForMe(field(one, "key") ?? "", privateKey).catch(() => null);
        if (opened) organizations[field(one, "id")] = toBase64(opened);
      }
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
    }
  }
  const secrets: Record<string, Secret> = {};
  const logins: Login[] = [];
  let unreadable = 0;
  const items: any[] = (field(all, "ciphers") ?? []).filter((item: any) => field(item, "type") === 1 && !field(item, "deletedDate") && !field(item, "archivedDate"));
  // In parts, so that a vault with thousands doesn't start tens of thousands of operations at once.
  for (let at = 0; at < items.length; at += 100) {
    await Promise.all(items.slice(at, at + 100).map(async (item) => {
      const id: string = field(item, "id");
      const login = field(item, "login") ?? {};
      const secret: Secret = [field(item, "key") ?? null, field(item, "organizationId") ?? null, field(login, "password") ?? null, field(login, "totp") ?? null];
      try {
        const itemKey = await keyOf(secret, key, organizations);
        const text = (value: unknown) => typeof value === "string" && value ? openText(value, itemKey) : Promise.resolve("");
        const uris: any[] = field(login, "uris") ?? [];
        const [name, user, ...addresses] = await Promise.all([text(field(item, "name")), text(field(login, "username")), ...uris.map((uri) => text(field(uri, "uri")))]);
        logins.push({
          id,
          name: name || "Without a name",
          user: user ?? "",
          uris: addresses.map((uri, i) => [uri, field(uris[i], "match") ?? null] as [string, number | null]).filter(([uri]) => uri),
          favorite: field(item, "favorite") === true,
          asks: field(item, "reprompt") === 1,
          hasPassword: Boolean(secret[2]),
          hasCode: Boolean(secret[3]),
          hidden: field(item, "viewPassword") === false,
        });
        secrets[id] = secret;
      } catch {
        unreadable++;
      }
    }));
  }
  logins.sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name));
  return { logins, secrets, organizations, unreadable };
}

async function keyOf([own, organization]: Secret, key: Uint8Array<ArrayBuffer>, organizations: Record<string, string>): Promise<Uint8Array<ArrayBuffer>> {
  if (organization && !organizations[organization]) throw new Unreadable("The key of the organization is missing.");
  const outer = organization ? fromBase64(organizations[organization]!) : key;
  return own ? open(own, outer) : outer;
}

/** `undefined`: it is locked. */
export const vault = (): Promise<Vault | undefined> => xgn.session.get("vault");

/** The password or the key of the codes of one login, at the moment when it is needed. */
export async function secretOf(id: string, what: "password" | "code"): Promise<string> {
  const { key, organizations, secrets } = await xgn.session.get();
  const secret: Secret | undefined = secrets?.[id];
  if (!key || !secret) throw new Error("The vault is locked.");
  const text = secret[what === "password" ? 2 : 3];
  return text ? openText(text, await keyOf(secret, fromBase64(key), organizations)) : "";
}
