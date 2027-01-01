import { POLYCHAT_APP_NAME, POLYCHAT_INSTALL_DESCRIPTION } from 'utils';

import { THEME_COLORS } from '@/components/ThemeProvider';
import { installScreenshots } from '@/utils/install-screenshots';

const icon = (file: string, size: number, purpose: 'any' | 'maskable' = 'any') => ({
  src: `/${file}`,
  sizes: `${size}x${size}`,
  type: 'image/png',
  purpose,
});

// Prerendered to /manifest.webmanifest at build time, so the install name and description come
// from the shared site constants. vite.config.ts cannot import them (see react-router.config.ts).
export const loader = () =>
  Response.json(
    {
      name: `${POLYCHAT_APP_NAME} - The AI Chat App`,
      short_name: POLYCHAT_APP_NAME,
      description: POLYCHAT_INSTALL_DESCRIPTION,
      start_url: '/',
      display: 'standalone',
      background_color: THEME_COLORS.light,
      theme_color: THEME_COLORS.light,
      icons: [
        ...[32, 48, 96, 144, 192, 512].map((size) => icon(`${size}x${size}.png`, size)),
        ...[192, 512].map((size) => icon(`maskable-${size}x${size}.png`, size, 'maskable')),
      ],
      categories: ['productivity', 'ai', 'chat'],
      screenshots: installScreenshots,
      orientation: 'portrait',
      prefer_related_applications: false,
    },
    { headers: { 'Content-Type': 'application/manifest+json' } }
  );
