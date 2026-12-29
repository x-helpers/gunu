// Whether a login belongs to a page, as Bitwarden decides it. A password only goes to a page that matches.

/** An address of the vault, which people also write without `https://`. */
function parse(uri: string): URL | null {
  try {
    const url = new URL(uri.includes("://") ? uri : `https://${uri}`);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** `site`: the part of the host of the page that one owner has. The browser knows it. */
export function matches(uri: string, match: number | null, page: URL, site: string): boolean {
  // An expression of the person. Nothing else about it can be checked.
  if (match === 4) {
    try {
      return new RegExp(uri, "i").test(page.href);
    } catch {
      return false;
    }
  }
  const saved = parse(uri);
  if (!saved) return false;
  switch (match ?? 0) {
    case 0:
      return Boolean(site) && (saved.hostname === site || saved.hostname.endsWith(`.${site}`));
    case 1:
      return saved.host === page.host;
    // `https://example.com` also begins `https://example.com.evil.test`, so the host has to be the same.
    case 2:
      return saved.host === page.host && page.href.startsWith(uri.includes("://") ? uri : saved.href);
    case 3:
      return page.href === uri || page.href === saved.href;
    default:
      return false;
  }
}

/** What opens with a click on a login of another site. */
export function opens(uris: [string, number | null][]): string | undefined {
  return uris.filter(([, match]) => match !== 4).map(([uri]) => parse(uri)?.href).find(Boolean);
}
