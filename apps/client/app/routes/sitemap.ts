import { INDEXED_PATHS, siteUrl } from '@/utils/seo';

// Prerendered to /sitemap.xml at build time, from the same list of pages that set a canonical.
export const loader = () =>
  new Response(
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...INDEXED_PATHS.map((path) => `  <url><loc>${siteUrl(path)}</loc></url>`),
      '</urlset>',
      '',
    ].join('\n'),
    { headers: { 'Content-Type': 'application/xml; charset=utf-8' } }
  );
