type Katex = (typeof import('katex'))['default'];

let katexModule: Katex | undefined;
let katexLoader: Promise<Katex> | undefined;

/** KaTeX and its stylesheet load the first time a reply contains math. */
export const loadKatex = () =>
  (katexLoader ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(
    ([module]) => (katexModule = module.default),
    (error: unknown) => {
      katexLoader = undefined;
      throw error;
    }
  ));

/** KaTeX if it has loaded already, so a formula can draw on its first render. */
export const getLoadedKatex = () => katexModule;
