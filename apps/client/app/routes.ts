import { type RouteConfig, layout, route } from '@react-router/dev/routes';

export default [
  // Files for crawlers, prerendered at build time (see react-router.config.ts).
  route('/robots.txt', 'routes/robots.ts'),
  route('/sitemap.xml', 'routes/sitemap.ts'),
  route('/manifest.webmanifest', 'routes/manifest.ts'),
  // OpenRouter's sign-in comes back here (OPENROUTER_CALLBACK_PATH in utils/openrouter-auth.ts).
  route('/connect/openrouter', 'routes/connect-openrouter.tsx'),
  layout('./layouts/chats.tsx', [
    // Static routes rank above the dynamic thread route, so none of these are thread ids.
    route('/privacy', 'routes/privacy.tsx'),
    route('/terms', 'routes/terms.tsx'),
    layout('./layouts/home.tsx', [
      route('/compare', 'routes/compare.tsx'),
      layout('./layouts/movie.tsx', [
        route('/movie', 'routes/movie.tsx'),
        route('/movie/:universeId/story/:storyId', 'routes/movie-story.tsx'),
        route('/movie/:universeId/:section?', 'routes/movie-universe.tsx'),
      ]),
      route('/project/:projectId', 'routes/project.tsx'),
      route('/:threadId?', 'routes/home.tsx'),
      route('/*', 'routes/not-found.tsx'), // Fix for dev server error
    ]),
  ]),
] satisfies RouteConfig;
