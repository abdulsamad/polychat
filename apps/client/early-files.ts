import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { ResolvedConfig } from 'vite';

import { PAGE_KIND } from './app/utils/page-kind.ts';

const CHAT_ROUTES = ['layouts/chats', 'layouts/home', 'routes/home'];

interface RouteManifest {
  routes: Record<string, { module: string; imports?: string[] } | undefined>;
}

/**
 * Names the chat page's code in index.html, so it downloads at once. React Router names only what
 * every page starts with, and the browser would find the rest one import after another.
 */
export const nameChatFiles = async (viteConfig: ResolvedConfig) => {
  const folder = join(viteConfig.root, 'build/client');
  const page = join(folder, 'index.html');
  const html = await readFile(page, 'utf8');
  const manifestFile = html.match(/\/assets\/manifest-\w+\.js/)?.[0];
  const manifest = manifestFile && (await readFile(join(folder, manifestFile), 'utf8'));
  const json = manifest?.match(/^window\.__reactRouterManifest=(\{.*\});?\s*(?:\/\/.*)?$/s)?.[1];
  if (!json || !html.includes('</head>')) {
    throw new Error("The chat page's code can't be named: React Router's files have changed");
  }

  const { routes }: RouteManifest = JSON.parse(json);
  const files = CHAT_ROUTES.flatMap((id) => {
    const route = routes[id];
    if (!route) throw new Error(`There is no route ${id} to name the code of`);
    return [route.module, ...(route.imports ?? [])];
  });
  const later = [...new Set(files)].filter((file) => !html.includes(file));
  const script = `if(${PAGE_KIND}==='chat')for(const href of ${JSON.stringify(later)})document.head.append(Object.assign(document.createElement('link'),{rel:'modulepreload',href}))`;
  // After the stylesheet, which the script waits for: any earlier, and these files hold up the first
  // paint. A function, as a replacement text would have its dollar signs read as patterns.
  await writeFile(
    page,
    html.replace('</head>', () => `<script>${script}</script></head>`)
  );
};
