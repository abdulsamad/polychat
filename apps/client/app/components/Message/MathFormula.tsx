import { useEffect, useMemo, useState } from 'react';

type Katex = (typeof import('katex'))['default'];

let katexModule: Katex | undefined;
let katexLoader: Promise<Katex> | undefined;

/** KaTeX and its stylesheet load the first time a reply contains math. */
const loadKatex = () =>
  (katexLoader ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(
    ([module]) => (katexModule = module.default),
    (error: unknown) => {
      katexLoader = undefined;
      throw error;
    }
  ));

/**
 * Renders a formula with KaTeX. Its untrusted-input settings: no \href, \url or HTML extensions
 * (trust is off by default) and capped sizes and macro expansion, so a reply cannot plant links or
 * blow up the layout. Errors show the source in red instead of throwing.
 */
const renderOptions = (displayMode: boolean) => ({
  displayMode,
  throwOnError: false,
  strict: 'ignore' as const,
  // In ems: real formulas stay well under this; \rule{1000em}{1000em} does not cover the reply.
  maxSize: 10,
  maxExpand: 1000,
});

/** A formula from a reply. Until KaTeX has loaded, or if it cannot, the TeX source shows. */
const MathFormula = ({ tex, display }: { tex: string; display: boolean }) => {
  const [katex, setKatex] = useState(() => katexModule);

  useEffect(() => {
    if (katex) return;
    let isCurrent = true;
    loadKatex().then(
      (module) => isCurrent && setKatex(() => module),
      // Offline or a failed chunk: the source stays, which still reads as math.
      () => undefined
    );
    return () => {
      isCurrent = false;
    };
  }, [katex]);

  const html = useMemo(() => {
    try {
      return katex?.renderToString(tex, renderOptions(display));
    } catch {
      // throwOnError covers bad syntax only; a formula nested too deep still throws. Show its
      // source rather than letting the error take down the whole reply.
      return undefined;
    }
  }, [katex, tex, display]);

  if (display) {
    return html ? (
      // KaTeX escapes the formula and builds its own markup, which is safe with trust off.
      <div
        className="my-4 overflow-x-auto overflow-y-hidden py-1"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    ) : (
      <pre className="my-4 overflow-x-auto font-mono text-sm text-muted-foreground">{tex}</pre>
    );
  }

  return html ? (
    <span dangerouslySetInnerHTML={{ __html: html }} />
  ) : (
    <code className="font-mono text-[0.85em] text-muted-foreground">{tex}</code>
  );
};

export default MathFormula;
