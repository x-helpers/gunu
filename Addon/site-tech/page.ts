// Looks at the page once, when the panel asks. It can only see what stands in the page, so a site can use more.

type Test = { generator?: RegExp; script?: RegExp; link?: RegExp; has?: string; cookie?: RegExp };
const RULES: [kind: string, name: string, test: Test][] = [
  ["System", "WordPress", { generator: /^WordPress ?([\d.]*)/i, link: /\/wp-(content|includes)\//, script: /\/wp-(content|includes)\// }],
  ["System", "Drupal", { generator: /^Drupal ?([\d.]*)/i, script: /\/core\/misc\/drupal/, has: "[data-drupal-selector]" }],
  ["System", "Joomla", { generator: /^Joomla/i, script: /\/media\/system\/js\// }],
  ["System", "Ghost", { generator: /^Ghost ?([\d.]*)/i }],
  ["System", "Wix", { generator: /^Wix/i, script: /static\.parastorage\.com|static\.wixstatic\.com/ }],
  ["System", "Squarespace", { script: /squarespace\.com|squarespace-cdn/ }],
  ["System", "Webflow", { generator: /^Webflow/i, has: "html[data-wf-page]" }],
  ["System", "MediaWiki", { generator: /^MediaWiki ?([\w.-]*)/i }],
  ["System", "Discourse", { generator: /^Discourse ?([\d.]*)/i }],
  ["System", "Hugo", { generator: /^Hugo ?([\d.]*)/i }],
  ["System", "Jekyll", { generator: /^Jekyll v?([\d.]*)/i }],
  ["System", "Docusaurus", { generator: /^Docusaurus v?([\d.]*)/i }],
  ["System", "Blogger", { generator: /^blogger/i }],
  ["Shop", "Shopify", { script: /cdn\.shopify\.com|\/cdn\/shop\//, link: /cdn\.shopify\.com|\/cdn\/shop\// }],
  ["Shop", "WooCommerce", { generator: /^WooCommerce ?([\d.]*)/i, script: /\/plugins\/woocommerce\// }],
  ["Shop", "Magento", { script: /\/static\/version\d+\/frontend\//, has: '[data-mage-init], script[type="text/x-magento-init"]' }],
  ["Shop", "PrestaShop", { generator: /^PrestaShop/i }],
  ["Framework", "Next.js", { script: /\/_next\/static\//, has: "#__next, script#__NEXT_DATA__" }],
  ["Framework", "Nuxt", { script: /\/_nuxt\//, has: "#__nuxt" }],
  ["Framework", "Gatsby", { generator: /^Gatsby ?([\d.]*)/i, has: "#___gatsby" }],
  ["Framework", "Astro", { generator: /^Astro v?([\d.]*)/i, has: "astro-island" }],
  ["Framework", "SvelteKit", { script: /\/_app\/immutable\//, link: /\/_app\/immutable\// }],
  ["Framework", "Angular", { has: "[ng-version]" }],
  ["Framework", "React", { has: "[data-reactroot], #__next, #___gatsby", script: /react(-dom)?[.@/-][\w.]*(production|min|\d)/ }],
  ["Framework", "Vue", { has: "[data-v-app], [data-server-rendered], #__nuxt", script: /\/vue[.@/-]/ }],
  ["Framework", "Svelte", { has: '[class*="svelte-"]' }],
  ["Framework", "Ruby on Rails", { has: 'meta[name="csrf-param"][content="authenticity_token"]' }],
  ["Framework", "Laravel", { cookie: /^XSRF-TOKEN=/m, has: "[wire\\:id]" }],
  ["Framework", "ASP.NET", { has: "input#__VIEWSTATE" }],
  ["Library", "jQuery", { script: /jquery(?:[.-](\d[\d.]*\d))?(?:\.slim)?(?:\.min)?\.js|\/jquery[@/](\d[\d.]*\d)/i }],
  ["Library", "Bootstrap", { script: /bootstrap[\w.@/-]*\.js/i, link: /bootstrap[\w.@/-]*\.css/i }],
  ["Library", "Tailwind CSS", { script: /cdn\.tailwindcss\.com|@tailwindcss\//, link: /tailwind[\w.-]*\.css/i }],
  ["Library", "htmx", { script: /htmx/, has: "[hx-get], [hx-post]" }],
  ["Library", "Alpine.js", { script: /alpine(js)?[.@/-]/i, has: "[x-data]" }],
  ["Library", "Three.js", { script: /\/three(\.module)?(\.min)?\.js|\/three@/, has: "canvas[data-engine^='three.js']" }],
  ["Library", "GSAP", { script: /gsap|TweenMax/i }],
  ["Fonts and icons", "Google Fonts", { link: /fonts\.(googleapis|gstatic)\.com/ }],
  ["Fonts and icons", "Adobe Fonts", { link: /use\.typekit\.net/, script: /use\.typekit\.net/ }],
  ["Fonts and icons", "Font Awesome", { link: /font-?awesome|fontawesome/i, script: /fontawesome/i }],
  ["Counters", "Google Analytics", { script: /google-analytics\.com|googletagmanager\.com\/gtag/, cookie: /^_ga=/m }],
  ["Counters", "Google Tag Manager", { script: /googletagmanager\.com\/gtm\.js/, has: 'iframe[src*="googletagmanager.com/ns.html"]' }],
  ["Counters", "Matomo", { script: /(matomo|piwik)\.js/, cookie: /^_pk_id/m }],
  ["Counters", "Plausible", { script: /plausible\.io/ }],
  ["Counters", "Hotjar", { script: /static\.hotjar\.com/, cookie: /^_hj/m }],
  ["Counters", "Microsoft Clarity", { script: /clarity\.ms/, cookie: /^_clck=/m }],
  ["Counters", "Meta Pixel", { script: /connect\.facebook\.net/, cookie: /^_fbp=/m }],
  ["Counters", "Yandex Metrica", { script: /mc\.yandex\.(ru|com)/, cookie: /^_ym_uid=/m }],
  ["Services", "Cloudflare", { script: /\/cdn-cgi\/|challenges\.cloudflare\.com|cloudflareinsights/ }],
  ["Services", "jsDelivr", { script: /cdn\.jsdelivr\.net/, link: /cdn\.jsdelivr\.net/ }],
  ["Services", "unpkg", { script: /unpkg\.com/, link: /unpkg\.com/ }],
  ["Services", "cdnjs", { script: /cdnjs\.cloudflare\.com/, link: /cdnjs\.cloudflare\.com/ }],
  ["Services", "reCAPTCHA", { script: /\/recaptcha\// }],
  ["Services", "hCaptcha", { script: /hcaptcha\.com/ }],
  ["Services", "Stripe", { script: /js\.stripe\.com/ }],
  ["Services", "PayPal", { script: /paypal\.com\/sdk/ }],
  ["Services", "Intercom", { script: /widget\.intercom\.io/ }],
  ["Services", "Sentry", { script: /sentry-cdn\.com|browser\.sentry/ }],
];

function look(): { kind: string; name: string; version: string }[] {
  const generators = [...document.querySelectorAll<HTMLMetaElement>('meta[name="generator" i]')].map((m) => m.content);
  // What was loaded and taken out of the page again counts too.
  const loaded = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
  const scripts = [...document.scripts].map((s) => s.src).concat(loaded.filter((r) => r.initiatorType === "script").map((r) => r.name));
  const links = [...document.querySelectorAll<HTMLLinkElement>("link[href]")].map((l) => l.href);
  const cookies = document.cookie.replaceAll("; ", "\n");
  const found = [];
  for (const [kind, name, test] of RULES) {
    const hit = (list: string[], rule?: RegExp) => rule && list.map((text) => rule.exec(text)).filter((m) => m !== null);
    const hits = [...(hit(generators, test.generator) ?? []), ...(hit(scripts, test.script) ?? []), ...(hit(links, test.link) ?? [])];
    if (!hits.length && !(test.has && document.querySelector(test.has)) && !test.cookie?.test(cookies)) continue;
    const version = [/^\d[\w.-]*$/].flatMap((is) => hits.flatMap((m) => m.slice(1)).filter((v) => v && is.test(v)))[0] ?? "";
    const angular = name === "Angular" ? document.querySelector("[ng-version]")?.getAttribute("ng-version") : "";
    found.push({ kind, name, version: angular || version });
  }
  return found;
}

xgn.onMessage((message: { do: string }) => (message.do === "look" ? look() : undefined));
