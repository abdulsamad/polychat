/**
 * What Python can use beyond the standard library, NumPy and pandas. Each is downloaded when code
 * imports it. Only libraries listed here ever load, and `files.json` pins their files.
 */
export const pythonLibraries = [
  { name: 'openpyxl', label: 'Excel support', modules: ['openpyxl'] },
  { name: 'scipy', label: 'SciPy', modules: ['scipy'] },
  { name: 'scikit-learn', label: 'scikit-learn', modules: ['sklearn', 'joblib'] },
  { name: 'sympy', label: 'SymPy', modules: ['sympy', 'mpmath'] },
] as const;

export type PythonLibrary = (typeof pythonLibraries)[number]['name'];

/** Said to the models and in the error for any other import. */
export const AVAILABLE_PYTHON =
  'the standard library, numpy, pandas, openpyxl (Excel files), scipy, scikit-learn and sympy';

/** pandas needs it for some options, but only an import in the code makes the app fetch it. */
export const SCIPY_NOTE =
  'Some pandas options need SciPy, such as Series.corr(method="spearman") and interpolate(method="cubic"): add "import scipy" when using one.';

/** Unclosed strings match too: trying again from every quote in one would freeze the page. */
const TEXT =
  /("""|''')(?:\\(?:[^]|$)|(?!\1)[^\\])*(?:\1|$)|"(?:\\(?:[^]|$)|[^"\\\n])*"?|'(?:\\(?:[^]|$)|[^'\\\n])*'?|#.*/g;
const LINE_CONTINUATION = /\\\r?\n/g;
const IMPORTS = /(?:^|[;:])[ \t]*(?:from[ \t]+([\w.]+)[ \t]+import\b|import[ \t]+([^;\n]+))/gm;
const DYNAMIC_IMPORTS = /\b(?:import_module|__import__)\(\s*(?:name\s*=\s*)?['"]([\w.]+)['"]/g;

const getImportedModules = (code: string) => {
  // Comments and strings often mention an import that never runs.
  const bare = code
    .replace(TEXT, (text) => (text.startsWith('#') ? '' : '""'))
    .replace(LINE_CONTINUATION, ' ');
  const uncommented = code
    .replace(TEXT, (text) => (/^(#|"""|''')/.test(text) ? '' : text))
    .replace(LINE_CONTINUATION, ' ');
  return new Set(
    [
      ...Array.from(bare.matchAll(IMPORTS), ([, from, list]) => from ?? list),
      ...Array.from(uncommented.matchAll(DYNAMIC_IMPORTS), ([, name]) => name),
    ].flatMap((modules) => modules.split(',').map((entry) => entry.trim().split(/[\s.]/)[0]))
  );
};

export const findPythonLibraries = (code: string): PythonLibrary[] => {
  const imported = getImportedModules(code);
  return pythonLibraries
    .filter(
      ({ name, modules }) =>
        modules.some((module) => imported.has(module)) ||
        // pandas reads and writes Excel files without an import of its own.
        (name === 'openpyxl' && /openpyxl|excel/i.test(code))
    )
    .map(({ name }) => name);
};

export const describeLibraries = (names: readonly PythonLibrary[]) =>
  new Intl.ListFormat('en').format(
    pythonLibraries.filter(({ name }) => names.includes(name)).map(({ label }) => label)
  );
