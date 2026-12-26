// Runs the app's real `ComparePane` in Chromium, Firefox and WebKit: when one run replaces another,
// no pane of the old one stays, and focus moves on. Playwright is not one of this repo's
// dependencies, so point it at a copy whose browsers are installed:
//   PLAYWRIGHT=/path/to/node_modules/playwright-core node scripts/test-compare-panes.mjs [browser...]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps/serverless/package.json'));
const esbuild = require('esbuild');
const playwright = require(process.env.PLAYWRIGHT ?? 'playwright-core');
const all = ['chromium', 'firefox', 'webkit'];
const named = all.filter((name) => process.argv.includes(name));

const { outputFiles } = await esbuild.build({
  stdin: {
    // Runs with the same lineup share the layout ids of their names, as in the app.
    contents: `import { useState } from 'react';
      import { flushSync } from 'react-dom';
      import { createRoot } from 'react-dom/client';
      import { AnimatePresence, motion } from 'motion/react';
      import ComparePane from './ComparePane';
      const Track = () => {
        const [{ panes, removed }, set] = useState({ panes: ['1-a', '1-b'], removed: null });
        window.show = (next, gone = null) => flushSync(() => set({ panes: next, removed: gone }));
        return (
          <AnimatePresence initial={false} mode="popLayout" custom={removed}>
            {panes.map((key) => (
              <ComparePane key={key} paneKey={key} animateIn={false} layoutDependency={panes.join()}>
                <motion.span layoutId={key.slice(2)} layoutDependency={key.slice(2)}>Name</motion.span>
                <button>Vote {key}</button>
              </ComparePane>
            ))}
          </AnimatePresence>
        );
      };
      createRoot(document.querySelector('main')).render(<Track />);`,
    resolveDir: join(root, 'apps/client/app/components/Compare'),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  format: 'iife',
  jsx: 'automatic',
  tsconfig: join(root, 'apps/client/tsconfig.json'),
  loader: { '.py': 'text', '.css': 'text', '.svg': 'empty' },
  define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
  logLevel: 'error',
});

for (const name of named.length ? named : all) {
  const browser = await playwright[name].launch();
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const page = await browser.newPage({ reducedMotion });
    await page.setContent('<!doctype html><main style="display:flex;height:300px"></main>');
    await page.addScriptTag({ content: outputFiles[0].text });
    const settle = async () => {
      await page.waitForTimeout(500);
      return page.evaluate(() => ({
        panes: [...document.querySelectorAll('[data-pane]')].map((pane) => pane.dataset.pane),
        focus: document.activeElement.closest('[data-pane]')?.dataset.pane,
      }));
    };
    await page.getByRole('button', { name: 'Vote 1-b' }).focus();
    for (const run of [2, 3, 4]) {
      await page.evaluate((keys) => window.show(keys), [`${run}-a`, `${run}-b`]);
      const expected = { panes: [`${run}-a`, `${run}-b`], focus: `${run}-b` };
      assert.deepEqual(await settle(), expected, `${name}: run ${run}`);
    }
    await page.evaluate(() => [5, 6, 7].forEach((run) => window.show([`${run}-a`, `${run}-b`])));
    assert.deepEqual(await settle(), { panes: ['7-a', '7-b'], focus: '7-b' }, `${name}: fast`);
    const leaving = await page.evaluate(() => {
      window.show(['7-a'], '7-b');
      return document.querySelector('[data-pane="7-b"]')?.inert;
    });
    assert.equal(leaving, true, `${name}: a removed pane fades, inert`);
    assert.deepEqual(await settle(), { panes: ['7-a'], focus: '7-a' }, `${name}: removed`);
    console.log(`ok    ${name}: ${reducedMotion}`);
  }
  await browser.close();
}
