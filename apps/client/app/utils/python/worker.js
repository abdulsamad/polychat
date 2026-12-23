// The sandbox's worker: starts Pyodide from files the app hands it and runs code in it. It is
// loaded as text (`?raw`) and runs in a frame with no network, so it can import nothing. What it
// posts is checked by the app, since the code it runs can post messages too.

let python;
/** Files the app handed over, by name. */
let files;
let queue = Promise.resolve();

const importText = (bytes) =>
  import(URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' })));

const start = async ({ prelude, available, libraryModules }) => {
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
  app.set('AVAILABLE', available);
  app.set('LIBRARY_MODULES', pyodide.toPy(libraryModules));
  pyodide.runPython(prelude, { globals: app });
  python = {
    pyodide,
    reset: app.get('reset'),
    run: app.get('run'),
    needsEarlier: app.get('needs_earlier'),
    importLibraries: app.get('import_libraries'),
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
  start: (message) => {
    ({ files } = message);
    return start(message);
  },
  reply: ({ files: inputs }) => {
    python.reset();
    for (const { name, bytes } of inputs) {
      python.pyodide.FS.writeFile(`/work/${name}`, new Uint8Array(bytes));
    }
  },
  install: async ({ names, packages }) => {
    const { lockfile, loadPackage, unpackArchive } = python.pyodide;
    Object.assign(files, packages);
    const known = names.filter((name) => lockfile.packages[name]);
    const quiet = () => {};
    if (known.length) await loadPackage(known, { messageCallback: quiet, errorCallback: quiet });
    const listed = new Map(
      Object.values(lockfile.packages).map(({ name, file_name }) => [file_name, name])
    );
    for (const file of Object.keys(packages)) {
      // Pyodide only logs a package it couldn't unpack, even one the others need.
      if (listed.has(file) && !python.pyodide.loadedPackages[listed.get(file)]) {
        throw new Error(`${file} could not be unpacked`);
      }
    }
    for (const [name, bytes] of Object.entries(packages)) {
      if (!listed.has(name)) unpackArchive(bytes, 'wheel');
      // Unpacked by now, and a phone has little memory to spare.
      delete files[name];
    }
    python.pyodide.runPython('import importlib; importlib.invalidate_caches()', {
      globals: python.pyodide.globals.get('dict')(),
    });
  },
  warm: ({ name }) => loadPackages(`import ${name}`),
  run: async ({ id, code, earlier, lacksEarlierLibraries, maxFileBytes, maxFiles }) => {
    const isLinked = python.needsEarlier(code, JSON.stringify(earlier));
    if (isLinked && lacksEarlierLibraries) {
      self.postMessage({ type: 'needs-earlier', id });
      return;
    }
    const before = isLinked ? earlier : [];
    for (const block of [...before, code]) {
      await loadPackages(block);
      python.importLibraries(block);
    }
    self.postMessage({ type: 'running', id });
    const {
      files: created,
      output,
      ...result
    } = JSON.parse(await python.run(code, JSON.stringify(before)));
    let room = maxFileBytes;
    const notes = [];
    const extra = created.splice(maxFiles).length;
    if (extra) {
      notes.push(
        `[Only the first ${maxFiles} files were handed over. The user did not get the other ${extra}.]`
      );
    }
    const sent = created.flatMap(({ path, name, size }) => {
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
    .catch((error) =>
      self.postMessage({ type: 'failed', step: data.type, message: String(error).slice(0, 500) })
    );
};

self.postMessage({ type: 'ready' });
