import type { Config } from '@react-router/dev/config';

export default {
  ssr: false, // Server-side render by default
  // Written out as static files, so their contents come from the shared site constants. Every
  // other path still gets the single-page app's index.html.
  prerender: ['/robots.txt', '/sitemap.xml'],
} satisfies Config;
