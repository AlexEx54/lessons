'use strict';

const SITE_URL = 'https://www.easyclass-edu.ru';

// Pages meant for search engines. Everything else the server answers is marked noindex, so a new page
// stays out of search until it is added here.
const PUBLIC_PAGES = new Map([
  ['/', '/index.html'],
  ['/terms', '/terms.html'],
  ['/privacy', '/privacy.html'],
  ['/consent', '/consent.html'],
  ['/games/numbers/', '/assets/games/numbers/index.html'],
  ['/trenazhery', '/assets/trainers/section/index.html'],
  ['/trenazhery/nepravilnye-glagoly', '/assets/trainers/irregular-verbs/index.html'],
  ['/trenazhery/past-simple', '/assets/trainers/past-simple/index.html'],
  ['/trenazhery/to-be', '/assets/trainers/to-be/index.html'],
]);

// Second addresses of public pages lead to the main one, so search engines do not count a page twice.
const SECOND_ADDRESSES = new Map([
  ['/index.html', '/'],
  ['/games/numbers', '/games/numbers/'],
  ['/trenazhery/', '/trenazhery'],
  ['/trenazhery/nepravilnye-glagoly/', '/trenazhery/nepravilnye-glagoly'],
  ['/trenazhery/past-simple/', '/trenazhery/past-simple'],
  ['/trenazhery/to-be/', '/trenazhery/to-be'],
]);

// Proves to Google Search Console that the site is ours; without it the access is lost.
const GOOGLE_VERIFICATION_FILE = 'google8551f511201d54c3.html';

// Pictures and scripts of public pages may be indexed; component preview pages also live in /assets/.
function isIndexable(pathname) {
  return PUBLIC_PAGES.has(pathname)
    || ['/robots.txt', '/sitemap.xml', '/favicon.ico'].includes(pathname)
    || (pathname.startsWith('/assets/') && !/(?:\/|\.html)$/.test(pathname));
}

// The page a teacher came to registration from arrives from the browser, so only known addresses are kept.
function signupPage(value) {
  return PUBLIC_PAGES.has(value) ? value : null;
}

// Closed pages are not listed here: a crawler has to open a page to see its noindex.
function robotsTxt() {
  return `User-agent: *\nDisallow: /api/\n\nSitemap: ${SITE_URL}/sitemap.xml\n`;
}

function sitemapXml() {
  const urls = [...PUBLIC_PAGES.keys()].map(pathname => `  <url><loc>${SITE_URL}${pathname}</loc></url>\n`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('')}</urlset>
`;
}

module.exports = {
  GOOGLE_VERIFICATION_FILE,
  PUBLIC_PAGES,
  SECOND_ADDRESSES,
  SITE_URL,
  isIndexable,
  robotsTxt,
  signupPage,
  sitemapXml,
};
