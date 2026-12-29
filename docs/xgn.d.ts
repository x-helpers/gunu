/**
 * What an add-on can use. Copy this file next to your scripts for completion and type checks in your
 * editor; it does not have to be in the package.
 */
declare namespace Xgn {
  type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

  interface Answer {
    status: number;
    /** `status` is from 200 to 299. */
    ok: boolean;
    headers: Record<string, string>;
    text(): Promise<string>;
    json(): Promise<any>;
  }

  interface ProxyServer {
    type: "http" | "socks5";
    host: string;
    port: number;
    user?: string;
    password?: string;
  }

  type ProxyChoice =
    /** What the system says. */
    | { mode: "system" }
    /** No server. */
    | { mode: "direct" }
    | {
        mode: "custom";
        /** Each with a name of your own. `direct` is taken: it means no server. */
        servers: Record<string, ProxyServer>;
        /** The first rule that knows a host decides. A host is `example.com`, `*.example.com` (with
         * `example.com` itself) or `*`. */
        rules?: { hosts: string[]; server: string }[];
        /** For every other host. */
        otherwise: string;
      };
}

declare const xgn: {
  readonly id: string;
  readonly version: string;
  /** The language of the browser: `en`, `pt-BR`, `fr` or `ru`. */
  readonly locale: string;
  /** Whether the browser is dark. In your own pages, `light-dark()` in CSS follows it by itself. */
  readonly dark: boolean;

  /** Values that stay, up to 1 MB for the add-on. Permission `storage`. */
  readonly storage: {
    get(): Promise<Record<string, any>>;
    get(key: string): Promise<any>;
    set(key: string, value: unknown): Promise<void>;
    remove(key: string): Promise<void>;
  };

  /**
   * Secrets, up to 4 MB: in memory only, never on the disk. Gone after 15 minutes without use, when the browser
   * closes, and when the add-on changes. Permission `session`, only in the pages of the add-on. With this
   * permission the scripts in websites reach neither `storage` nor `fetch`.
   */
  readonly session: {
    get(): Promise<Record<string, any>>;
    get(key: string): Promise<any>;
    set(key: string, value: unknown): Promise<void>;
    clear(): Promise<void>;
    /** Other minutes than 15, or 0: until the browser closes. Counts until the values are gone. */
    rest(minutes: number): Promise<void>;
  };
  /** Copies without a trace in clipboard histories. The answer: after how many seconds it is gone, or 0 for never. Permission `session`. */
  copySecret(text: string): Promise<number>;

  /**
   * Asks a server that `hosts` in the manifest names, only over https and without the cookies of the
   * person. The rules of the page (CORS, CSP) don't count for it.
   */
  fetch(url: string, options?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<Xgn.Answer>;

  /** Only in the pages of the add-on. */
  readonly tabs: {
    /** The website in front, or `null` when there is none. `site` is the part of its host that one owner has:
     * `example.co.uk` for `www.example.co.uk`. Permission `tabs`. */
    current(): Promise<{ url: string; title: string; site: string } | null>;
    /** Permission `tabs`. */
    reload(): Promise<void>;
    open(url: string): Promise<void>;
    /** To the scripts of this add-on in the page in front. Fails when none runs there. `origin`: only when the
     * page is still of this one (`https://example.com`). Give it with everything that only this site may know. */
    send(message: unknown, options?: { origin?: string }): Promise<any>;
  };

  /** Only in the pages of the add-on. Permission `proxy`. The choice stays after a restart. */
  readonly proxy: {
    get(): Promise<Xgn.ProxyChoice>;
    /** `restart`: it counts only after the browser was closed and opened again (Windows, the first time). */
    set(choice: Xgn.ProxyChoice): Promise<{ restart: boolean }>;
  };

  /** Up to four letters on the button in the toolbar, `""` for none. Only in the pages of the add-on. */
  badge(text: string, color?: string): Promise<void>;
  /** What the listener returns is the answer. Returns a function that ends it. */
  onMessage(listener: (message: any) => unknown): () => void;
  openOptions(): Promise<void>;
  /** Closes the panel, or the tab with the page. */
  close(): Promise<void>;
};
