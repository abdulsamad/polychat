import { siteUrl } from '@/utils/seo';

// Prerendered to /robots.txt at build time. The API is for the app, not for search results.
export const loader = () =>
  new Response(`User-agent: *\nDisallow: /api/\n\nSitemap: ${siteUrl('/sitemap.xml')}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
