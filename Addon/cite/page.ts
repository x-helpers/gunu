// Reads who wrote the page and when, from what sites say about it for search engines and libraries.

function meta(...names: string[]): string[] {
  for (const name of names) {
    const found = [...document.querySelectorAll<HTMLMetaElement>(`meta[name="${name}" i], meta[property="${name}" i]`)];
    const values = found.map((m) => m.content.trim()).filter(Boolean);
    if (values.length) return [...new Set(values)];
  }
  return [];
}

/** The article in the JSON-LD blocks, if there is one. */
function linkedData(): any {
  for (const block of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data = JSON.parse(block.textContent ?? "");
      const all = [data, data["@graph"]].flat(2).filter(Boolean);
      const article = all.find((d) => /Article|Posting|Report|Book|WebPage/.test(String(d["@type"])) && (d.author || d.datePublished));
      if (article) return article;
    } catch {
      // Sites write mistakes into it. The other places may still know.
    }
  }
  return {};
}

xgn.onMessage((message: { do: string }) => {
  if (message.do !== "read") return;
  const data = linkedData();
  const people = [data.author].flat().map((a) => (typeof a === "string" ? a : a?.name)).filter((a) => typeof a === "string");
  const authors = meta("citation_author", "dc.creator", "author", "article:author", "parsely-author").filter((a) => !/^https?:/.test(a));
  const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href;
  return {
    title: meta("citation_title", "og:title", "dc.title")[0] ?? (document.title || location.hostname),
    authors: (authors.length ? authors : people).slice(0, 50),
    date: meta("citation_publication_date", "citation_date", "article:published_time", "dc.date", "date")[0] ?? data.datePublished ?? "",
    site: meta("citation_journal_title", "og:site_name")[0] ?? location.hostname.replace(/^www\./, ""),
    journal: meta("citation_journal_title")[0] ?? "",
    volume: meta("citation_volume")[0] ?? "",
    issue: meta("citation_issue")[0] ?? "",
    pages: [...meta("citation_firstpage"), ...meta("citation_lastpage")].join("-"),
    doi: (meta("citation_doi", "dc.identifier")[0] ?? "").replace(/^(doi:|https?:\/\/(dx\.)?doi\.org\/)/i, ""),
    url: canonical && canonical.startsWith("http") ? canonical : location.href,
  };
});
