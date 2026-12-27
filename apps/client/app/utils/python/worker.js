// The sandbox's worker: starts Pyodide from files the app hands it and runs code in it. It is
// loaded as text (`?raw`) and runs in a frame with no network, so it can import nothing. What it
// posts is checked by the app, since the code it runs can post messages too.

let python;
/** Files the app handed over, by name. */
let files;
let queue = Promise.resolve();
let runId;
/** Fonts Python waits for, by name. */
const fontsAsked = new Map();

/** Resolves with whether the app could get it. */
const askFont = (font) => {
  if (!fontsAsked.has(font)) {
    let answer;
    const isHere = new Promise((resolve) => (answer = resolve));
    fontsAsked.set(font, { isHere, answer });
    self.postMessage({ type: 'needs-font', id: runId, font });
  }
  return fontsAsked.get(font).isHere;
};

const saveFont = (name, bytes) => {
  python.pyodide.FS.mkdirTree('/fonts');
  python.pyodide.FS.writeFile(`/fonts/${name}`, new Uint8Array(bytes));
};

const importText = (bytes) =>
  import(URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' })));

const start = async ({ prelude, available, fontLabels, libraryModules, maxTableMb }) => {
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
  app.set('MAX_TABLE_MB', maxTableMb);
  app.set('LIBRARY_MODULES', pyodide.toPy(libraryModules));
  app.set('draw_chart', drawChart);
  app.set('ask_font', askFont);
  app.set('FONT_LABELS', pyodide.toPy(fontLabels));
  pyodide.runPython(prelude, { globals: app });
  python = {
    pyodide,
    reset: app.get('reset'),
    run: app.get('run'),
    needsEarlier: app.get('needs_earlier'),
    importLibraries: app.get('import_libraries'),
    findImports: pyodide.pyimport('pyodide.code').find_imports,
    sitePackages: pyodide.runPython('import site; site.getsitepackages()[0]'),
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
      // XlsxWriter, which PowerPoint needs, would otherwise take over from openpyxl.
      'import pandas; pandas.set_option("display.width", 160, "display.max_columns", 30, "io.excel.xlsx.writer", "openpyxl")',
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
      // A project's files have a folder of their own.
      if (name.includes('/')) {
        python.pyodide.FS.mkdirTree(`/work/${name.slice(0, name.lastIndexOf('/'))}`);
      }
      // Handed over, not copied: a large file would be in memory twice.
      python.pyodide.FS.writeFile(`/work/${name}`, new Uint8Array(bytes), { canOwn: true });
    }
  },
  install: async ({ packages }) => {
    const { loadPackage, lockfile, unpackArchive } = python.pyodide;
    Object.assign(files, packages);
    const listed = new Map(
      Object.entries(lockfile.packages).map(([key, { name, file_name }]) => [
        file_name,
        { key, name },
      ])
    );
    // With pyarrow there at its import, pandas would keep text in another way than in other runs.
    if (Object.keys(packages).some((file) => file.startsWith('pyarrow-'))) {
      await loadPackages('import pandas');
    }
    const known = Object.keys(packages).flatMap((file) => listed.get(file) ?? []);
    const quiet = () => {};
    if (known.length) {
      await loadPackage(
        known.map(({ key }) => key),
        { messageCallback: quiet, errorCallback: quiet }
      );
    }
    for (const { name } of known) {
      // Pyodide only logs a package it couldn't unpack, even one the others need.
      if (!python.pyodide.loadedPackages[name]) throw new Error(`${name} could not be unpacked`);
    }
    for (const [name, bytes] of Object.entries(packages)) {
      if (name.endsWith('.ttf')) {
        saveFont(name, bytes);
      } else if (!listed.has(name)) {
        // Otherwise it would land in the working folder, among the person's files.
        unpackArchive(bytes, 'wheel', { extractDir: python.sitePackages });
      }
      // Unpacked by now, and a phone has little memory to spare.
      delete files[name];
    }
    python.pyodide.runPython('import importlib; importlib.invalidate_caches()', {
      globals: python.pyodide.globals.get('dict')(),
    });
  },
  warm: ({ name }) => loadPackages(`import ${name}`),
  run: async ({
    id,
    code,
    earlier,
    lacksEarlierLibraries,
    maxFileBytes,
    maxTotalBytes,
    maxFiles,
  }) => {
    runId = id;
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
        const [is, all] = [size, maxTotalBytes].map((bytes) => Math.ceil(bytes / 104_857.6) / 10);
        notes.push(
          `[${name} is ${is} MB. Files made in one reply can total ${all} MB, so it wasn't handed over. Try a smaller one.]`
        );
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
  if (data.type === 'font') {
    // Not in the queue, where the run that waits for it is.
    const { name, bytes } = data;
    if (bytes) saveFont(name, bytes);
    fontsAsked.get(name)?.answer(Boolean(bytes));
    fontsAsked.delete(name);
    return;
  }
  queue = queue
    .then(() => handlers[data.type](data))
    .catch((error) =>
      self.postMessage({ type: 'failed', step: data.type, message: String(error).slice(0, 500) })
    );
};

self.postMessage({ type: 'ready' });
