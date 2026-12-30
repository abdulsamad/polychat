import type { MetaDescriptor } from 'react-router';

import { POLYCHAT_APP_DESCRIPTION, POLYCHAT_APP_NAME, POLYCHAT_APP_URL } from 'utils';

/** The pages search engines should list. Each is its own canonical address; the sitemap lists them. */
export const INDEXED_PATHS = ['/', '/compare', '/privacy', '/terms'] as const;

type IndexedPath = (typeof INDEXED_PATHS)[number];

/** An absolute address on the production domain, which link previews and sitemaps require. */
export const siteUrl = (path: string) => new URL(path, POLYCHAT_APP_URL).href;

/** The home page's title, which chats have until they are named in the tab (`usePageTitle`). */
export const HOME_TITLE = `AI Chat App for Gemini, GPT, Claude and More | ${POLYCHAT_APP_NAME}`;

const ogImage = siteUrl('/og-image.jpg');

/**
 * A page's full set of search and link-preview tags. React Router replaces a parent route's meta
 * rather than merging it, so a route with its own page returns the whole set from here. The
 * canonical address is always on the production domain, so copies on other hosts point back to it.
 */
export const pageMeta = ({
  title,
  description,
  path,
}: {
  title: string;
  description: string;
  path: IndexedPath;
}): MetaDescriptor[] => {
  const url = siteUrl(path);
  return [
    { title },
    { name: 'description', content: description },
    { tagName: 'link', rel: 'canonical', href: url },
    { property: 'og:type', content: 'website' },
    { property: 'og:site_name', content: POLYCHAT_APP_NAME },
    { property: 'og:url', content: url },
    { property: 'og:title', content: title },
    { property: 'og:description', content: description },
    { property: 'og:image', content: ogImage },
    { property: 'og:image:width', content: '1200' },
    { property: 'og:image:height', content: '630' },
    { name: 'twitter:card', content: 'summary_large_image' },
    { name: 'twitter:title', content: title },
    { name: 'twitter:description', content: description },
    { name: 'twitter:image', content: ogImage },
  ];
};

/** A page kept out of search results, such as one that does not exist. */
export const noindexMeta = (title: string): MetaDescriptor[] => [
  { title },
  { name: 'robots', content: 'noindex' },
];

/** Describes the app to search engines. No ratings: there are none to report. */
export const appStructuredData = {
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name: POLYCHAT_APP_NAME,
  url: siteUrl('/'),
  description: POLYCHAT_APP_DESCRIPTION,
  applicationCategory: 'UtilitiesApplication',
  operatingSystem: 'Any',
  browserRequirements: 'Requires JavaScript',
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
};
