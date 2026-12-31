import type { Config } from '@react-router/dev/config';

import { nameChatFiles } from './early-files.ts';
import { writeServiceWorker } from './offline-build.ts';

export default {
  ssr: false, // Server-side render by default
  // Written out as static files, so their contents come from the shared site constants (Node loads
  // vite.config.ts and cannot import them there). Every other path still gets the single-page app's
  // index.html.
  prerender: ['/robots.txt', '/sitemap.xml', '/manifest.webmanifest'],
  buildEnd: async ({ viteConfig }) => {
    await nameChatFiles(viteConfig);
    // Last, as it notes what is in index.html.
    await writeServiceWorker(viteConfig);
  },
} satisfies Config;
