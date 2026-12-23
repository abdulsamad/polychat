// The sandbox's worker: starts Pyodide from files the app hands it and runs code in it. It is
// loaded as text (`?raw`) and runs in a frame with no network, so it can import nothing. What it
// posts is checked by the app, since the code it runs can post messages too.

let python;
let queue = Promise.resolve();

const importText = (bytes) =>
  import(URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' })));

const start = async (files, prelude) => {
  // Pyodide fetches its parts by address. There is no network here, so they come from memory.
  self.fetch = async (request) => {
    const name = String(request.url ?? request)
      .split('/')
      .pop();
    const bytes = files[name];
    if (!bytes) return new Response(null, { status: 404 });
    return new Response(bytes, {
      headers: {
        'content-type': name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream',
      },
    });
  };
  const [{ default: createPyodideModule }, { loadPyodide }] = await Promise.all([
    importText(files['pyodide.asm.mjs']),
    importText(files['pyodide.mjs']),
  ]);
  const pyodide = await loadPyodide({
    createPyodideModule,
    indexURL: 'https://python.invalid/',
    env: { HOME: '/work' },
  });
  const app = pyodide.globals.get('dict')();
  pyodide.runPython(prelude, { globals: app });
  python = {
    pyodide,
    reset: app.get('reset'),
    run: app.get('run'),
    findImports: pyodide.pyimport('pyodide.code').find_imports,
  };
};

const loadPackages = async (code) => {
  const found = python.findImports(code);
  const imports = found.toJs();
  found.destroy();
  const name = ['pandas', 'dateutil', 'pytz'].some((entry) => imports.includes(entry))
    ? 'pandas'
    : imports.includes('numpy')
      ? 'numpy'
      : undefined;
  if (!name || python.pyodide.loadedPackages[name]) return;
  const quiet = () => {};
  await python.pyodide.loadPackage(name, { messageCallback: quiet, errorCallback: quiet });
  python.pyodide.runPython(`import ${name}`, { globals: python.pyodide.globals.get('dict')() });
  if (name === 'pandas') {
    python.pyodide.runPython(
      'import pandas; pandas.set_option("display.width", 160, "display.max_columns", 30)',
      { globals: python.pyodide.globals.get('dict')() }
    );
  }
};

const handlers = {
  start: ({ files, prelude }) => start(files, prelude),
  reply: ({ files }) => {
    python.reset();
    for (const { name, bytes } of files) {
      python.pyodide.FS.writeFile(`/work/${name}`, new Uint8Array(bytes));
    }
  },
  install: ({ packages }) => {
    for (const bytes of Object.values(packages)) python.pyodide.unpackArchive(bytes, 'wheel');
    python.pyodide.runPython('import importlib; importlib.invalidate_caches()', {
      globals: python.pyodide.globals.get('dict')(),
    });
  },
  warm: ({ name }) => loadPackages(`import ${name}`),
  run: async ({ id, code, earlier, maxFileBytes, maxFiles }) => {
    for (const block of [...earlier, code]) await loadPackages(block);
    self.postMessage({ type: 'running', id });
    const { files, output, ...result } = JSON.parse(
      await python.run(code, JSON.stringify(earlier))
    );
    let room = maxFileBytes;
    const notes = [];
    const extra = files.splice(maxFiles).length;
    if (extra) {
      notes.push(
        `[Only the first ${maxFiles} files were handed over. The user did not get the other ${extra}.]`
      );
    }
    const sent = files.flatMap(({ path, name, size }) => {
      if (size > room) {
        notes.push(`[${name} is too big to hand over, so the user did not get it.]`);
        return [];
      }
      room -= size;
      const { buffer } = python.pyodide.FS.readFile(path);
      return [{ name, bytes: buffer }];
    });
    const text = { ...result, output: [output, ...notes].filter(Boolean).join('\n') };
    self.postMessage(
      { type: 'result', id, json: JSON.stringify(text), files: sent },
      sent.map(({ bytes }) => bytes)
    );
  },
};

self.onmessage = ({ data }) => {
  queue = queue
    .then(() => handlers[data.type](data))
    .catch((error) => self.postMessage({ type: 'failed', message: String(error).slice(0, 500) }));
};

self.postMessage({ type: 'ready' });
