/**
 * What Python can use beyond the standard library, NumPy and pandas. Each is downloaded when code
 * imports it. Only libraries listed here ever load, and `files.json` pins their files.
 */
export const pythonLibraries = [
  { name: 'openpyxl', label: 'Excel support', modules: ['openpyxl'] },
  { name: 'scipy', label: 'SciPy', modules: ['scipy'] },
  { name: 'scikit-learn', label: 'scikit-learn', modules: ['sklearn', 'joblib'] },
  { name: 'statsmodels', label: 'statsmodels', modules: ['statsmodels', 'patsy'] },
  { name: 'sympy', label: 'SymPy', modules: ['sympy', 'mpmath'] },
  { name: 'python-docx', label: 'Word support', modules: ['docx'] },
  { name: 'python-pptx', label: 'PowerPoint support', modules: ['pptx'] },
  { name: 'fpdf2', label: 'PDF support', modules: ['fpdf'] },
  { name: 'pypdf', label: 'PDF tools', modules: ['pypdf'] },
  { name: 'pyarrow', label: 'Parquet support', modules: ['pyarrow'] },
] as const;

export type PythonLibrary = (typeof pythonLibraries)[number]['name'];

/**
 * Fonts for text that Noto Sans, which comes with PDF support, can't write. `documents.py` says
 * which letters each is for, and asks for one when a PDF first needs it.
 */
export const pythonFonts: Record<string, string> = {
  'NotoSansDevanagari-Bold.ttf': 'the bold Hindi font',
  'NotoSansArabic-Bold.ttf': 'the bold Arabic font',
  'DejaVuSans.ttf': 'the symbols font',
  'NotoEmoji_400Regular.ttf': 'the emoji font',
  'NotoSansSC_400Regular.ttf': 'the Chinese font',
  'NotoSansTC_400Regular.ttf': 'the Traditional Chinese font',
  'NotoSansJP_400Regular.ttf': 'the Japanese font',
  'NotoSansKR_400Regular.ttf': 'the Korean font',
};

/** Said to the models and in the error for any other import. */
export const AVAILABLE_PYTHON =
  'the standard library, numpy, pandas, openpyxl (Excel files), scipy, scikit-learn, statsmodels, sympy, python-docx (import docx), python-pptx (import pptx), fpdf2 (import fpdf), pypdf and pyarrow (Parquet files)';

/** pandas needs it for some options, but only an import in the code makes the app fetch it. */
export const SCIPY_NOTE =
  'Some pandas options need SciPy, such as Series.corr(method="spearman") and interpolate(method="cubic"): add "import scipy" when using one.';

export const STATSMODELS_NOTE =
  "Draw statsmodels charts with show_chart, since its own .plot() needs matplotlib. Its online datasets (get_rdataset) and X-13 don't work here.";

/** Scores can't tell a typo from another company: "Acme North" and "Acme South" score 0.8. */
export const NAME_MATCHING_NOTE =
  'To match names that are written differently, or find near-duplicates, clean them first (case, punctuation, Ltd as Limited), but keep legal forms and the letters of every language. Score pairs with difflib. For over 200 names, score only the closest by scikit-learn, TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 3)), compared 500 rows at a time. Only names that are the same once cleaned, and not empty, are sure: never merge others silently. Print how many are sure, uncertain and without a match, then the uncertain pairs with spelling scores. For over 30, print some and save all as a CSV file in /output.';

const DOCUMENT_CHART_NOTE =
  'For a chart in a Word or PDF file, chart_image takes what show_chart does, but only the kinds bar, barh, stacked, stacked100, line, area, scatter, histogram and pie, and returns a PNG for doc.add_picture(png) or pdf.image(png, w=pdf.epw).';
const POWERPOINT_NOTE = 'In PowerPoint use its own charts, which stay editable.';
const PDF_NOTE = [
  'In a PDF keep to Helvetica, without add_font: here it has European languages, Hindi, Arabic, Chinese, Japanese and Korean, symbols such as \u2713, \u2192 and \u2265, and emoji without color. Arabic starts on the left unless each cell, table cell and paragraph has align="R". For other scripts make a Word file.',
  'Before a PDF heading with a chart, write: if pdf.will_page_break(130): pdf.add_page()',
].join(' ');

/** What models can't know about Word, PowerPoint and PDF files here. */
export const DOCUMENT_NOTE = [DOCUMENT_CHART_NOTE, POWERPOINT_NOTE, PDF_NOTE].join(' ');

/** Only for a chat that has one, so the tool's description stays the same and short in the others. */
export const ATTACHED_DOCUMENT_NOTE =
  'The text of each Word and PowerPoint file from the chat is beside it, under its name with .md added, such as Report.docx.md. Read that to answer questions: it has the clause and list numbers, comments and tracked changes ({++added++}, {--deleted--}), which are hard to get from the file. To change such a file, open it by its name, change only what was asked, in the text of its runs so the formatting stays, and save it under a new name.';

/** Only for a chat that has one, too. How long pages take was measured in Firefox, the slowest. */
export const ATTACHED_PDF_NOTE =
  'pypdf reads the text of a PDF, and can merge, split, reorder and rotate its pages. It can\'t change the text on a page, and gets nothing from a scan or from what a picture or chart shows. page.images does not work here, as it needs Pillow. For a table use page.extract_text(extraction_mode="layout"), which keeps the columns apart. It reads about 20 pages a second, so go through a long PDF a few hundred pages a run, keep the text in a variable and print only what you need. A page that gives no text is a scan or a picture: unless you see it yourself, tell the user that it has no text to read here, and never guess what it says. A PDF with a password or other protection usually can\'t be opened here, so ask for a copy without it. Save a changed PDF in /output under a new name. Files made in one reply can total 10 MB, so for a larger one say so and offer fewer pages.';

/** How to call show_chart in prelude.py. The same in every request, so Claude's cache stays usable. */
export const SHOW_CHART_NOTE = [
  'call show_chart(data, kind, x=None, y=None, title=None, unit=None, target=None), already defined: data is a DataFrame, Series, dict or list, x a column name, y a column name or a list of them, one per series.',
  'Kinds: "bar", "barh" (sideways, for rankings and long names), "stacked" and "stacked100" (a y column per part), "line" (low= and high= name the columns of a range around it, such as a forecast\'s), "area", "scatter" (size= a column drawn as dot area; the first text column names the dots), "histogram" (x is the raw column, y groups it, bins= about how many), "box" (y is the raw column, x groups it), "heatmap" (a wide table such as df.corr(numeric_only=True) or a pivot table), "combo" (bars, with line= the columns drawn as lines and line_unit= their unit), "waterfall" (x names the steps, y is each change, never the balance after it, so use .diff() on balances; totals= names the rows that are totals), "treemap" (many parts of a whole, group= an optional column), "sankey" (a row per flow: x from, to= to, y how much; a name in both x and to is one stop in the middle, so for before and after write "Pro (June)" and "Pro (July)") and "pie" (a few shares of a whole, never answers where people could pick several; bars compare better).',
  'histogram and box take any number of rows, the others at most 1000, so aggregate first.',
  'Always give a title, and rename columns to plain words, as people see them. unit is that of y, such as "$" or "%"; with "%", 25 means 25%, so multiply fractions by 100. target draws a line at a number, or at each one in a dict such as {"Goal": 100}. y_title names the numbers and x_title the categories, in barh too, where the first row is at the top.',
].join(' ');

/** Unclosed strings match too: trying again from every quote in one would freeze the page. */
export const PYTHON_TEXT =
  /("""|''')(?:\\(?:[^]|$)|(?!\1)[^\\])*(?:\1|$)|"(?:\\(?:[^]|$)|[^"\\\n])*"?|'(?:\\(?:[^]|$)|[^'\\\n])*'?|#.*/g;
const LINE_CONTINUATION = /\\\r?\n/g;
const IMPORTS = /(?:^|[;:])[ \t]*(?:from[ \t]+([\w.]+)[ \t]+import\b|import[ \t]+([^;\n]+))/gm;
const DYNAMIC_IMPORTS = /\b(?:import_module|__import__)\(\s*(?:name\s*=\s*)?['"]([\w.]+)['"]/g;

const getImportedModules = (code: string) => {
  // Comments and strings often mention an import that never runs.
  const bare = code
    .replace(PYTHON_TEXT, (text) => (text.startsWith('#') ? '' : '""'))
    .replace(LINE_CONTINUATION, ' ');
  const uncommented = code
    .replace(PYTHON_TEXT, (text) => (/^(#|"""|''')/.test(text) ? '' : text))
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
        // pandas reads and writes these files without an import of its own.
        (name === 'openpyxl' && /openpyxl|excel/i.test(code)) ||
        (name === 'pyarrow' && /parquet/i.test(code))
    )
    .map(({ name }) => name);
};

/** Models reach for these to match names. None is here, and the error alone doesn't say what is. */
const NAME_MATCHING_MODULES = [
  'difflib',
  'rapidfuzz',
  'thefuzz',
  'fuzzywuzzy',
  'Levenshtein',
  'jellyfish',
];

/**
 * The rules that only some replies need. A run gets them back with its result when its code first
 * uses what they are about, so they are not in every request. Code the model never sees the result
 * of (the Run button) is told all of them at the start instead.
 */
export const findPythonNotes = (code: string): string[] => {
  const imported = getImportedModules(code);
  const uses = (...modules: string[]) => modules.some((module) => imported.has(module));
  return [
    uses('docx', 'fpdf') && DOCUMENT_CHART_NOTE,
    uses('pptx') && POWERPOINT_NOTE,
    uses('fpdf') && PDF_NOTE,
    uses('statsmodels') && STATSMODELS_NOTE,
    (uses(...NAME_MATCHING_MODULES) || /TfidfVectorizer/.test(code)) && NAME_MATCHING_NOTE,
  ].filter((note) => typeof note === 'string');
};

export const describeLibraries = (names: readonly PythonLibrary[]) =>
  new Intl.ListFormat('en').format(
    pythonLibraries.filter(({ name }) => names.includes(name)).map(({ label }) => label)
  );
