import { type RouteConfig, layout, route } from '@react-router/dev/routes';

export default [
  // Files for crawlers, prerendered at build time (see react-router.config.ts).
  route('/robots.txt', 'routes/robots.ts'),
  route('/sitemap.xml', 'routes/sitemap.ts'),
  route('/manifest.webmanifest', 'routes/manifest.ts'),
  // OpenRouter's sign-in comes back here (OPENROUTER_CALLBACK_PATH in utils/openrouter-auth.ts).
  route('/connect/openrouter', 'routes/connect-openrouter.tsx'),
  layout('./layouts/home.tsx', [
    // Static routes rank above the dynamic thread route, so /compare is never a thread id.
    route('/compare', 'routes/compare.tsx'),
    route('/:threadId?', 'routes/home.tsx'),
    route('/*', 'routes/not-found.tsx'), // Fix for dev server error
  ]),
] satisfies RouteConfig;
