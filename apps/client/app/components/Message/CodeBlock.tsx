import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { atom, useAtomValue } from 'jotai';
import { ArrowDownIcon, CodeIcon, DownloadIcon, EyeIcon, PlayIcon } from 'lucide-react';
import { useTheme } from 'next-themes';
import { PrismAsync as SyntaxHighlighter } from 'react-syntax-highlighter';
import oneDark from 'react-syntax-highlighter/dist/esm/styles/prism/one-dark';
import oneLight from 'react-syntax-highlighter/dist/esm/styles/prism/one-light';

import { threadAtom } from '@/store';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { DrawnDiagram, Fold } from '@/components/ThreadExport/Drawn';
import { cn, downloadBlob } from '@/utils';
import { getPreviewKind, type PreviewKind } from '@/utils/code-preview';
import useCodeRun, { type PythonBlock } from '@/hooks/useCodeRun';
import { moveThread, stopFollowing } from '@/hooks/useFollowLatest';
import useLongCode, { CAPPED_CODE_HEIGHT, CAPPED_CODE_MASK } from '@/hooks/useLongCode';
import useShowResult from '@/hooks/useShowResult';
import { CodeRunContext } from './code-run';
import CodePreview from './CodePreview';
import CodeRunResult, { describeCodeRun } from './CodeRunResult';
import CopyButton from './CopyButton';
import { describeProgressBriefly } from './PythonOutput';
import { renderCode } from './render-code';
import { useExportDrawings, useIsStaticExport } from './static-export';

// Demo chats exist to show what a reply can become, so their previews open first.
const isDemoThreadAtom = atom((get) => Boolean(get(threadAtom)?.metadata.isDemo));

interface CodeBlockProps {
  code: string;
  filename?: string;
  index: number;
  /** Whether the block's closing fence has arrived. Previews wait for it. */
  isComplete?: boolean;
  /** Whether the reply is still adding to it. A stopped one may never get its closing fence. */
  isWriting?: boolean;
  /** Part of a reply's text, so its Python can be run. Code a model already ran is not. */
  isRunnable?: boolean;
  /** The reply's Python before this block. What this one needs of it runs first. */
  earlierPython?: PythonBlock[];
  language?: string;
}

const runButtonClassName =
  'h-8 gap-1.5 px-2 text-code-foreground hover:bg-code-foreground/10 hover:text-code-foreground active:scale-[0.95] aria-disabled:cursor-default aria-disabled:opacity-50 motion-reduce:active:scale-100 pointer-coarse:h-11 pointer-coarse:min-w-11';

const views = ['code', 'preview'] as const;
type View = (typeof views)[number];
const viewLabels: Record<View, string> = { code: 'Code', preview: 'Preview' };
const viewIcons = { code: CodeIcon, preview: EyeIcon } satisfies Record<View, unknown>;

const extensionByLanguage: Record<string, string> = {
  bash: 'sh',
  css: 'css',
  html: 'html',
  javascript: 'js',
  js: 'js',
  json: 'json',
  jsx: 'jsx',
  markdown: 'md',
  md: 'md',
  python: 'py',
  py: 'py',
  shell: 'sh',
  sql: 'sql',
  text: 'txt',
  ts: 'ts',
  tsx: 'tsx',
  typescript: 'ts',
  xml: 'xml',
  yaml: 'yml',
  yml: 'yml',
};

const safeFilename = (filename: string) => {
  const basename = filename.split(/[\\/]/).pop() || '';
  return basename
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/^\.+/, '')
    .trim();
};

export const isPython = (language?: string | null) => /^(?:python3?|py)$/i.test(language ?? '');

/** Over code an exported file can't show as what it makes. */
const undrawnNotes: Record<PreviewKind, string> = {
  html: 'This code makes a web page. You can run it in PolyChat.',
  mermaid: "This diagram couldn't be drawn. Its code is below.",
  svg: "This picture couldn't be drawn. Its code is below.",
};

/** What a block is called on the page and when downloaded. */
export const getCodeFilename = (filename: string | undefined, language: string, index: number) => {
  const lowerCase = language.toLowerCase();
  const extension =
    extensionByLanguage[lowerCase] || (/^[a-z0-9]{1,12}$/.test(lowerCase) ? lowerCase : 'txt');
  return safeFilename(filename || '') || `snippet-${index}.${extension}`;
};

/**
 * Eases the block's height to its content's, so switching between code and preview, a diagram
 * finishing, or a page resizing glides instead of jumping. Off while the code is still streaming
 * in, so the block grows with the text, and instant for reduced motion.
 */
const SmoothHeight = ({ enabled, children }: { enabled: boolean; children: ReactNode }) => {
  const contentRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!enabled || !content) {
      setHeight(undefined);
      return;
    }
    const observer = new ResizeObserver(() => setHeight(content.offsetHeight));
    observer.observe(content);
    return () => observer.disconnect();
  }, [enabled]);

  return (
    <div
      style={enabled ? { height } : undefined}
      className="overflow-hidden transition-[height] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none">
      <div ref={contentRef}>{children}</div>
    </div>
  );
};

const CodeBlock = ({
  code,
  filename,
  index,
  isComplete = true,
  isWriting = false,
  isRunnable = false,
  earlierPython,
  language = 'text',
}: CodeBlockProps) => {
  const normalizedLanguage = language.toLowerCase();
  const downloadName = getCodeFilename(filename, language, index);
  const { resolvedTheme } = useTheme();
  const isStaticExport = useIsStaticExport();
  // Dark is the default until the resolved theme is known.
  const codeTheme = resolvedTheme === 'light' ? oneLight : oneDark;
  const drawings = useExportDrawings();
  const codeKind = getPreviewKind(normalizedLanguage);
  // An exported file runs no script. It shows what was drawn for it instead of a preview.
  const previewKind = isStaticExport ? undefined : codeKind;
  const fileKind = isStaticExport && isComplete ? codeKind : undefined;
  const drawn = fileKind && fileKind !== 'html' ? drawings?.getDiagram(fileKind, code) : undefined;
  const codeRunSource = useContext(CodeRunContext);
  const canRun = isRunnable && Boolean(codeRunSource) && isPython(language);
  const {
    state: runState,
    run,
    stop,
  } = useCodeRun({ name: downloadName, code }, codeRunSource, earlierPython);
  const isRunning = runState.status === 'running';
  const ranAtRef = useRef(0);
  const resultRef = useRef<HTMLElement>(null);
  // Below a long block, or in a short Compare pane, the progress and result can land out of sight.
  const [isResultHidden, setIsResultHidden] = useState(false);
  const hasResult = runState.status === 'done' || runState.status === 'unavailable';
  useEffect(() => {
    const result = resultRef.current;
    if (!(isRunning || hasResult) || !result) {
      setIsResultHidden(false);
      return;
    }
    const observer = new IntersectionObserver(
      ([{ boundingClientRect, intersectionRect }]) =>
        setIsResultHidden(intersectionRect.height < Math.min(48, boundingClientRect.height)),
      { threshold: [0, 0.05, 0.1, 0.25, 0.5, 1] }
    );
    observer.observe(result);
    return () => observer.disconnect();
  }, [isRunning, hasResult]);
  const blockRef = useRef<HTMLElement>(null);
  const showResultWhenDone = useShowResult(blockRef, resultRef, hasResult);
  const pressRun = () => {
    if (!isComplete) return;
    if (!isRunning) {
      showResultWhenDone();
      ranAtRef.current = performance.now();
      void run();
      // A double tap on Run would otherwise stop what it started.
    } else if (performance.now() - ranAtRef.current > 500) stop();
    else showResultWhenDone();
  };
  const isDemoThread = useAtomValue(isDemoThreadAtom);
  const [view, setView] = useState<View>(isDemoThread ? 'preview' : 'code');
  // Panels fade in only after a switch, not when the reply first appears.
  const [hasSwitched, setHasSwitched] = useState(false);
  const switchTo = (next: View) => {
    flushSync(() => {
      setView(next);
      setHasSwitched(true);
    });
    // The sticky header can be pressed far down long code, where a short preview would be off screen.
    const block = blockRef.current;
    const viewport = block?.closest('[data-slot="scroll-area-viewport"]');
    if (!block || !viewport) return;
    const distance = block.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
    if (distance >= 0) return;
    stopFollowing(viewport);
    moveThread(viewport, viewport.scrollTop + distance);
  };
  const panelEnter = hasSwitched && 'animate-in fade-in-0 duration-150 motion-reduce:animate-none';
  const tabsId = useId();
  const showsPreview = Boolean(previewKind && isComplete && view === 'preview');
  const selectedView: View = showsPreview ? 'preview' : 'code';
  const tabId = (tab: View) => `${tabsId}-${tab}-tab`;
  const panelId = `${tabsId}-panel`;

  // Arrow keys move between the two tabs, as in any tab list.
  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const other: View = selectedView === 'code' ? 'preview' : 'code';
    const keyTargets: Record<string, View> = {
      ArrowLeft: other,
      ArrowRight: other,
      Home: 'code',
      End: 'preview',
    };
    const next = keyTargets[event.key];
    if (!next) return;
    event.preventDefault();
    if (next === 'preview' && !isComplete) return;
    switchTo(next);
    document.getElementById(tabId(next))?.focus();
  };

  const lineCount = code.split('\n').length;
  const longCode = useLongCode(lineCount, isWriting);
  // An exported file has no button to show the rest with.
  const isLong = longCode.isLong && !isStaticExport;
  const isCapped = longCode.isCapped && !isStaticExport;

  const downloadCode = () =>
    downloadBlob(new Blob([code], { type: 'text/plain;charset=utf-8' }), downloadName);

  // Kept between renders: highlighting long code again would hold up the press that opens it.
  const highlightedCode = useMemo(
    () => (
      <SyntaxHighlighter
        wrapLongLines={false}
        PreTag="div"
        CodeTag="code"
        customStyle={{
          background: 'transparent',
          margin: 0,
          minWidth: 'max-content',
          padding: '1rem',
        }}
        codeTagProps={{ className: 'font-mono text-[0.8125rem] leading-6' }}
        language={normalizedLanguage}
        // An export colors its tokens from a stylesheet, so they follow the reader's theme.
        useInlineStyles={!isStaticExport}
        renderer={isStaticExport ? undefined : renderCode}
        // A renderer would otherwise turn it on.
        wrapLines={false}
        style={codeTheme}>
        {code}
      </SyntaxHighlighter>
    ),
    [code, codeTheme, isStaticExport, normalizedLanguage]
  );

  const panels =
    showsPreview && previewKind ? (
      <div
        id={panelId}
        role="tabpanel"
        aria-labelledby={tabId('preview')}
        className={cn(panelEnter)}>
        <CodePreview code={code} kind={previewKind} name={downloadName.replace(/\.[^.]+$/, '')} />
      </div>
    ) : (
      <div
        ref={longCode.panelRef}
        id={panelId}
        {...(previewKind ? { role: 'tabpanel', 'aria-labelledby': tabId('code') } : {})}
        onScroll={longCode.revealScrolled}
        style={isCapped ? { height: CAPPED_CODE_HEIGHT } : undefined}
        className={cn(
          'block w-full min-w-0 max-w-full overflow-x-auto overscroll-x-contain [contain:inline-size] [scrollbar-gutter:stable]',
          isLong && 'overflow-y-hidden',
          panelEnter
        )}>
        <div
          // Paper wraps long lines, so an export's code can't be held to its longest one.
          className={cn(!isStaticExport && 'w-max min-w-full')}
          style={isCapped ? { maskImage: CAPPED_CODE_MASK } : undefined}>
          {highlightedCode}
        </div>
      </div>
    );

  const content = (
    <>
      {panels}
      {isLong && !showsPreview && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={longCode.isExpanded}
          aria-controls={panelId}
          aria-label={`${longCode.isExpanded ? 'Show less' : `Show all ${lineCount} lines`} of ${downloadName}`}
          onClick={longCode.toggle}
          className="h-9 w-full rounded-none border-t border-code-foreground/10 text-code-foreground/80 tabular-nums hover:bg-code-foreground/10 hover:text-code-foreground active:scale-100 active:bg-code-foreground/15 focus-visible:ring-inset focus-visible:ring-offset-0 pointer-coarse:h-11">
          {longCode.isExpanded ? 'Show less' : `Show all ${lineCount} lines`}
        </Button>
      )}
    </>
  );

  const block = (
    <figure
      ref={blockRef}
      className={cn(
        'isolate my-4 block w-full min-w-0 max-w-full overflow-clip rounded-xl border border-code-foreground/10 bg-code text-code-foreground shadow-sm',
        isStaticExport && 'export-code'
      )}>
      <figcaption
        className={cn(
          // Its names and buttons are no part of the text someone selects around it.
          '@container flex min-h-10 select-none items-center justify-between gap-3 border-b border-code-foreground/10 bg-code-header px-2.5 py-1.5 pointer-coarse:py-1 pointer-coarse:pr-1 sm:px-3',
          // Cut code too, so the header doesn't drop out of view as the block closes.
          isLong && !showsPreview && 'sticky top-0 z-10'
        )}>
        <div className="flex min-w-0 items-center gap-2 font-mono text-xs">
          <span className="truncate text-code-foreground" title={downloadName}>
            {downloadName}
          </span>
          <span
            className={cn(
              'shrink-0 rounded-md border border-code-foreground/10 px-1.5 py-0.5 text-[0.6875rem] text-code-foreground/75',
              !isStaticExport && 'hidden @xs:block',
              // The larger tabs need its room on phones, and the name's extension says the same.
              previewKind && 'pointer-coarse:@max-md:hidden',
              // Makes room for the block's name, which results refer to.
              isResultHidden && '@xs:hidden @lg:block'
            )}>
            {normalizedLanguage}
          </span>
        </div>
        {canRun && (
          <span role="status" className="sr-only">
            {describeCodeRun(runState)}
            {runState.status === 'done' && runState.outcome.result.note && (
              <>. {runState.outcome.result.note}</>
            )}
          </span>
        )}
        {/* An exported file runs no script, so it has no buttons. */}
        {!isStaticExport && (
          <div className="flex shrink-0 items-center gap-1 pointer-coarse:gap-0">
            {previewKind && (
              <div
                role="tablist"
                aria-label="Show code or preview"
                className="mr-1 flex items-center rounded-md border border-code-foreground/10 p-0.5">
                {views.map((tab) => {
                  const Icon = viewIcons[tab];
                  const isSelected = selectedView === tab;
                  const isWaiting = tab === 'preview' && !isComplete;

                  return (
                    <button
                      key={tab}
                      id={tabId(tab)}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      aria-controls={panelId}
                      tabIndex={isSelected ? 0 : -1}
                      disabled={isWaiting}
                      title={isWaiting ? 'Preview opens once the code finishes' : undefined}
                      onClick={() => switchTo(tab)}
                      onKeyDown={onTabKeyDown}
                      className={cn(
                        'relative flex h-6 items-center justify-center gap-1 rounded-[0.3rem] px-1.5 font-sans text-xs text-code-foreground/70 transition-colors duration-150 hover:text-code-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 sm:px-2',
                        // On touch the tap area is taller than the tab, as tall as the buttons.
                        'pointer-coarse:h-8 pointer-coarse:min-w-11 pointer-coarse:after:absolute pointer-coarse:after:-inset-y-1.5 pointer-coarse:after:inset-x-0',
                        isSelected && 'bg-code-foreground/10 text-code-foreground'
                      )}>
                      <Icon className="size-3.5" aria-hidden="true" />
                      <span className="pointer-coarse:@max-[18rem]:sr-only">{viewLabels[tab]}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {canRun && isResultHidden && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`See the ${isRunning ? 'progress' : 'result'} of ${downloadName}`}
                onClick={() => {
                  resultRef.current?.focus({ preventScroll: true });
                  resultRef.current?.scrollIntoView({ block: 'start' });
                }}
                className={cn(runButtonClassName, 'tabular-nums')}>
                <ArrowDownIcon className="size-3.5" aria-hidden="true" />
                {isRunning ? describeProgressBriefly(runState.progress) : 'Result'}
              </Button>
            )}
            {canRun && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                title={
                  isRunning
                    ? 'Stop'
                    : isComplete
                      ? 'Run in your browser'
                      : 'Run once the code finishes'
                }
                aria-label={`${isRunning ? 'Stop' : 'Run'} ${downloadName}`}
                aria-disabled={!isComplete}
                onClick={pressRun}
                className={runButtonClassName}>
                {isRunning ? (
                  <Spinner className="size-3.5" aria-hidden="true" />
                ) : (
                  <PlayIcon className="size-3.5" aria-hidden="true" />
                )}
                <span
                  className={cn(
                    // Leaves room for the block's name beside the Result button on small phones.
                    isResultHidden && !isRunning && 'pointer-coarse:@max-[18rem]:sr-only'
                  )}>
                  {isRunning ? 'Stop' : 'Run'}
                </span>
              </Button>
            )}
            <CopyButton
              text={code}
              label="Code"
              className="text-code-foreground hover:bg-code-foreground/10 hover:text-code-foreground pointer-coarse:size-11"
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              title={`Download ${downloadName}`}
              aria-label={`Download ${downloadName}`}
              onClick={downloadCode}
              className="h-8 px-2 text-code-foreground pointer-coarse:h-11 pointer-coarse:min-w-11 transition-[translate,scale,background-color,color] duration-150 ease-[var(--ease-out)] hover:-translate-y-0.5 hover:bg-code-foreground/10 hover:text-code-foreground active:scale-[0.95] motion-reduce:hover:translate-y-0 motion-reduce:active:scale-100">
              <DownloadIcon className="size-3.5" />
              <span className="hidden @md:inline">Download</span>
            </Button>
          </div>
        )}
      </figcaption>
      {previewKind ? (
        // Long code runs its own glide, and once open it is too tall for this one.
        <SmoothHeight
          enabled={isComplete && (showsPreview || !isLong || (isCapped && !longCode.isGliding))}>
          {content}
        </SmoothHeight>
      ) : drawn ? (
        <>
          <DrawnDiagram diagram={drawn} isSvg={fileKind === 'svg'} />
          <Fold name="code" about={downloadName} className="drawn-code">
            {content}
          </Fold>
        </>
      ) : (
        <>
          {fileKind && (
            <p className="border-b border-code-foreground/10 px-4 py-2.5 text-xs text-code-foreground/75">
              {undrawnNotes[fileKind]}
            </p>
          )}
          {content}
        </>
      )}
    </figure>
  );

  if (!canRun || !codeRunSource) return block;
  return (
    <>
      {block}
      <CodeRunResult ref={resultRef} state={runState} name={downloadName} source={codeRunSource} />
    </>
  );
};

export default CodeBlock;
