import { isTouchDevice } from '@/utils';
import chartImage from './chart-image.js?raw';
import documents from './documents.py?raw';
import prelude from './prelude.py?raw';
import { AVAILABLE_PYTHON, pythonFonts, pythonLibraries } from './libraries';
import { MAX_CREATED_FILES } from './results';
import worker from './worker.js?raw';

const workerSource = `${worker}\n${chartImage}`;

/**
 * Where model-written Python runs: a worker inside a hidden iframe with an opaque origin, so it
 * can't reach the app's page, storage or keys, and a policy with no network at all. The app hands
 * everything in and gets results back as messages, which it must check like any outside input.
 * Run `scripts/test-python.mjs` after changing anything here: it tries to get out in each browser.
 */
const policy = [
  "default-src 'none'",
  // Pyodide compiles WebAssembly and builds functions from text; its code arrives as blobs.
  "script-src 'unsafe-inline' 'unsafe-eval' blob:",
  'worker-src blob: data:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

/**
 * Starts the worker and passes messages both ways. Safari starts a module worker only from a
 * blob: address here and Chrome only from a data: one, so the second is tried when the first fails.
 *
 * The code can post messages of its own but can't touch this script, so this is where a flood of
 * them, or one too big for the app to read without freezing, ends the worker.
 */
const relay = `(() => {
  const MAX_MESSAGES = 20;
  const MAX_JSON_CHARS = 4_000_000;
  const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
  const isResult = ({ json, files }) =>
    typeof json === 'string' &&
    json.length <= MAX_JSON_CHARS &&
    Array.isArray(files) &&
    files.length <= ${MAX_CREATED_FILES} &&
    files.every((file) => typeof file?.name === 'string' && file.bytes instanceof ArrayBuffer);
  addEventListener('message', ({ source, data: { workerSource } }) => {
    if (source !== parent) return;
    const start = (address, onFailure) => {
      const worker = new Worker(address, { type: 'module' });
      let isReady = false;
      let received = 0;
      worker.onmessage = ({ data }) => {
        if (!isReady) {
          isReady = true;
          addEventListener('message', ({ source, data }) => {
            if (source !== parent) return;
            received = 0;
            worker.postMessage(data.message, data.transfer);
          });
        }
        received += 1;
        const { type } = data ?? {};
        if (received > MAX_MESSAGES || (type === 'result' && !isResult(data))) {
          worker.terminate();
          worker.onmessage = null;
          parent.postMessage({ type: 'misbehaved' }, '*');
        } else if (type === 'result') {
          const files = data.files.map(({ name, bytes }) => ({ name: name.slice(0, 255), bytes }));
          const message = { type, id: text(data.id, 100), json: data.json, files };
          parent.postMessage(message, '*', files.map(({ bytes }) => bytes));
        } else {
          parent.postMessage(
            {
              type: text(type, 20),
              id: text(data?.id, 100),
              step: text(data?.step, 20),
              font: text(data?.font, 100),
              message: text(data?.message, 500),
            },
            '*'
          );
        }
      };
      worker.onerror = (event) => {
        event.preventDefault();
        if (!isReady) onFailure();
      };
    };
    start(
      URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' })),
      () => start('data:text/javascript,' + encodeURIComponent(workerSource), () =>
        parent.postMessage(
          { type: 'failed', step: 'start', message: 'The worker did not start.' },
          '*'
        )
      )
    );
  }, { once: true });
})();`;

const sandboxDocument = [
  '<!doctype html>',
  `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
  '<meta name="referrer" content="no-referrer">',
  `<script>${relay}</script>`,
].join('\n');

export interface PythonSandbox {
  post: (message: unknown, transfer?: ArrayBuffer[]) => void;
  remove: () => void;
}

export const openPythonSandbox = (
  files: Record<string, ArrayBuffer>,
  onMessage: (data: unknown) => void
): PythonSandbox => {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.title = 'Python';
  frame.hidden = true;
  frame.srcdoc = sandboxDocument;

  // Until the worker listens, messages wait their turn behind the one that starts Python.
  let waiting: Parameters<PythonSandbox['post']>[] | undefined = [
    [
      {
        type: 'start',
        files,
        prelude: `${prelude}\n${documents}`,
        available: AVAILABLE_PYTHON,
        fontLabels: pythonFonts,
        maxTableMb: isTouchDevice() ? 400 : 1200,
        libraryModules: ['numpy', 'pandas', ...pythonLibraries.flatMap(({ modules }) => modules)],
      },
      Object.values(files),
    ],
  ];
  const send: PythonSandbox['post'] = (message, transfer = []) =>
    frame.contentWindow?.postMessage({ message, transfer }, '*', transfer);
  const listen = ({ source, data }: MessageEvent) => {
    if (source !== frame.contentWindow) return;
    if (waiting && data?.type === 'ready') {
      waiting.forEach((args) => send(...args));
      waiting = undefined;
      return;
    }
    onMessage(data);
  };
  window.addEventListener('message', listen);
  frame.addEventListener('load', () => frame.contentWindow?.postMessage({ workerSource }, '*'), {
    once: true,
  });
  document.body.append(frame);

  return {
    post: (...args) => {
      if (waiting) waiting.push(args);
      else send(...args);
    },
    remove: () => {
      window.removeEventListener('message', listen);
      frame.remove();
    },
  };
};
