import {
  isValidElement,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import { useReducedMotion } from 'motion/react';
import { TerminalIcon } from 'lucide-react';
import Markdown, { type Components, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary';
import { clsx } from 'clsx';
import type { ChatCitation, ChatSource } from 'utils';

import { Card } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableHeader,
  TableHead,
  TableFooter,
  TableRow,
  TableCell,
} from '@/components/ui/table';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import CodeBlock from '@/components/Message/CodeBlock';
import CopyButton from '@/components/Message/CopyButton';
import MathFormula from '@/components/Message/MathFormula';
import MessageImage from '@/components/Message/MessageImage';
import { normalizeMath } from '@/utils/markdown-math';
import { hasClosingFence } from '@/utils/code-preview';
import { splitWebLinks } from '@/utils/web-links';
import { placeCitationMarks, remarkCitations, type CitationTarget } from '@/utils/citations';
import { STREAM_FADE_MS, createFadeTracker, rehypeStreamFade } from '@/utils/stream-fade';
import { CitationMarker, describeSources } from './Sources';
import { useIsStaticExport } from './static-export';

interface IText {
  isUser: boolean;
  messageClassNames: HTMLAttributes<HTMLSpanElement>['className'];
  message?: string;
  /** Selectable on touch screens too, where a long press otherwise selects the message. */
  isSelectable?: boolean;
  /** The reply's sources and where it cites them, shown as numbered markers in the text. */
  sources?: ChatSource[];
  citations?: ChatCitation[];
  /** A reply still arriving: its new words fade in. */
  isStreaming?: boolean;
}

interface MarkdownNode {
  children?: MarkdownNode[];
  data?: { meta?: unknown; hProperties?: Record<string, unknown> };
  lang?: string | null;
  meta?: string | null;
  position?: {
    start: { line: number; offset?: number };
    end: { line: number; offset?: number };
  };
  type: string;
  value?: string;
}

/**
 * A reply first shown while streaming fades in whole only while this short: a first update, not
 * a long reply opened mid-stream.
 */
const MOUNT_FADE_MAX_CHARS = 600;

const filenamePattern = /^(?:[\w@.-]+[\\/])*[\w@.-]+\.[a-z0-9]{1,12}$/i;

const remarkCodeFilenames = () => (tree: MarkdownNode) => {
  if (!tree.children) return;

  for (let index = 0; index < tree.children.length - 1; index += 1) {
    const paragraph = tree.children[index];
    const code = tree.children[index + 1];
    const child = paragraph.type === 'paragraph' ? paragraph.children?.[0] : undefined;
    const isStandaloneValue = paragraph.children?.length === 1 && child?.value;
    const filename = isStandaloneValue ? child.value!.trim() : '';

    if (
      code.type !== 'code' ||
      !['inlineCode', 'text'].includes(child?.type || '') ||
      !filenamePattern.test(filename)
    ) {
      continue;
    }

    code.meta = `${code.meta || ''} filename=${JSON.stringify(filename)}`.trim();
    tree.children.splice(index, 1);
    index -= 1;
  }
};

/**
 * Numbers each code block in reading order and marks whether its closing fence has arrived, so a
 * preview never runs code that is still streaming in. Both land on the block's `code` element.
 */
const remarkCodeBlocks = () => (tree: MarkdownNode, file: { value?: unknown }) => {
  const source = String(file.value ?? '');
  let blockIndex = 0;

  const visit = (node: MarkdownNode) => {
    if (node.type === 'code') {
      blockIndex += 1;
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      node.data = {
        ...node.data,
        hProperties: {
          ...node.data?.hProperties,
          dataBlockIndex: blockIndex,
          dataComplete:
            start !== undefined && end !== undefined && hasClosingFence(source.slice(start, end)),
        },
      };
    }
    node.children?.forEach(visit);
  };

  visit(tree);
};

const getFilename = (meta?: string) => {
  if (!meta) return undefined;

  const namedMatch = /(?:filename|file|title)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s]+))/i.exec(meta);
  if (namedMatch) return namedMatch[1] || namedMatch[2] || namedMatch[3];

  const bareValue = meta.trim();
  return filenamePattern.test(bareValue) ? bareValue : undefined;
};

const getTextContent = (content: ReactNode): string => {
  if (typeof content === 'string' || typeof content === 'number') return String(content);
  if (Array.isArray(content)) return content.map(getTextContent).join('');
  if (isValidElement<{ children?: ReactNode }>(content))
    return getTextContent(content.props.children);
  return '';
};

/**
 * A word of a streaming reply. Its fade start is kept from when the element appears, so later
 * updates never shift a running fade, and a word whose element is replaced (bold or a list closing
 * around it) carries on from where its fade was instead of blinking out.
 */
const Word = ({
  'data-start': start,
  node: _node,
  ...rest
}: ComponentProps<'span'> & { 'data-start'?: number; node?: unknown }) => {
  const startRef = useRef<number | undefined>(undefined);
  if (start === undefined) startRef.current = undefined;
  else startRef.current ??= start;
  return (
    <span
      {...rest}
      {...(startRef.current ? { style: { animationDelay: `${startRef.current}ms` } } : {})}
    />
  );
};

const markdownComponents: Components = {
  span: Word,
  code(props) {
    const { children, className, node, ...rest } = props;
    // remark-math marks formulas as code with these classes.
    if (/\bmath-(?:inline|display)\b/.test(className || '')) {
      return (
        <MathFormula
          tex={String(children).trim()}
          display={className?.includes('math-display') ?? false}
        />
      );
    }
    const match = /language-([^\s]+)/.exec(className || '');
    const code = String(children).replace(/\n$/, '');
    const meta = typeof node?.data?.meta === 'string' ? node.data.meta : undefined;
    const spansMultipleLines = node?.position?.start.line !== node?.position?.end.line;
    const isBlock = Boolean(match || meta || spansMultipleLines);

    if (isBlock) {
      return (
        <CodeBlock
          code={code}
          filename={getFilename(meta)}
          index={Number(node?.properties.dataBlockIndex) || 1}
          isComplete={node?.properties.dataComplete === true}
          language={match?.[1] || 'text'}
        />
      );
    }

    return (
      <code
        {...rest}
        className="rounded-md border border-border/70 bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-foreground [overflow-wrap:anywhere]">
        {children}
      </code>
    );
  },
  pre: ({ children }) => <>{children}</>,
  h1: ({ children }) => (
    <h1 className="mt-6 mb-3 text-xl font-semibold tracking-tight text-balance first:mt-0 sm:text-2xl">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-6 mb-3 text-lg font-semibold tracking-tight text-balance first:mt-0 sm:text-xl">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-5 mb-2 text-base font-semibold text-balance first:mt-0 sm:text-lg">
      {children}
    </h3>
  ),
  p: ({ children }) => (
    <p className="my-3 text-[0.9375rem] leading-7 [text-wrap:pretty] first:mt-0 last:mb-0 sm:text-base">
      {children}
    </p>
  ),
  ul: ({ children }) => (
    <ul className="my-3 list-disc space-y-1.5 pl-6 marker:text-primary">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-3 list-decimal space-y-1.5 pl-6 marker:font-medium marker:text-muted-foreground">
      {children}
    </ol>
  ),
  li: ({ children }) => (
    <li className="min-w-0 pl-1 leading-7 [overflow-wrap:anywhere]">{children}</li>
  ),
  blockquote: function Blockquote({ children }) {
    const isStaticExport = useIsStaticExport();
    const quoteText = getTextContent(children).trim();
    // An exported file runs no script, so it has no copy button.
    const canCopy = Boolean(quoteText) && !isStaticExport;

    return (
      <blockquote className="relative my-4 min-w-0 border-l-2 border-primary/70 bg-muted/60 py-2 pr-12 pl-4 text-muted-foreground italic [overflow-wrap:anywhere]">
        {canCopy && (
          <span className="absolute top-1 right-1 not-italic">
            <CopyButton text={quoteText} label="Quote" />
          </span>
        )}
        {children}
      </blockquote>
    );
  },
  a: ({ children, href, node }) => {
    // A citation marker, made by remarkCitations.
    const number = node?.properties.dataCitation;
    if (typeof number === 'number' && href) {
      const { dataLabel, dataHost } = node!.properties;
      return (
        <CitationMarker
          number={number}
          href={href}
          label={String(dataLabel ?? '')}
          host={typeof dataHost === 'string' ? dataHost : undefined}
        />
      );
    }
    return <MessageLink href={href}>{children}</MessageLink>;
  },
  img: ({ src, alt, title }) => (src ? <MessageImage src={src} alt={alt} title={title} /> : null),
  hr: () => <hr className="my-6 border-border" />,
  table: ({ children }) => (
    <Table className="my-4 min-w-[32rem] border-collapse overflow-hidden rounded-lg border border-border bg-card">
      {children}
    </Table>
  ),
  thead: ({ children }) => (
    <TableHeader className="border-b border-border bg-muted text-foreground">
      {children}
    </TableHeader>
  ),
  tbody: ({ children }) => (
    <TableBody className="divide-y divide-border bg-card">{children}</TableBody>
  ),
  tfoot: ({ children }) => (
    <TableFooter className="border-t border-border bg-muted/70">{children}</TableFooter>
  ),
  tr: ({ children }) => (
    <TableRow className="transition-colors hover:bg-accent/50">{children}</TableRow>
  ),
  th: ({ children }) => (
    <TableHead className="px-4 py-3 text-left font-semibold text-foreground text-balance">
      {children}
    </TableHead>
  ),
  td: ({ children }) => <TableCell className="px-4 py-2.5 text-foreground">{children}</TableCell>,
};

// Single dollars stay text; normalizeMath turns math written with them into `$$`.
const remarkPlugins: Options['remarkPlugins'] = [
  remarkGfm,
  [remarkMath, { singleDollarTextMath: false }],
  remarkCodeFilenames,
  remarkCodeBlocks,
];

/**
 * A link in a message, opened in a new tab: the reply's markdown links and the user's own. The
 * user's bubble is the primary color, so links there keep the bubble's text color and stand out by
 * their underline instead.
 */
const MessageLink = ({
  href,
  inBubble = false,
  children,
}: {
  href?: string;
  inBubble?: boolean;
  children: ReactNode;
}) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer noopener"
    className={clsx(
      // Long press shows the link's own preview and menu on iOS, which links elsewhere skip.
      'font-medium underline underline-offset-4 [overflow-wrap:anywhere] [-webkit-touch-callout:default]',
      inBubble
        ? 'text-current decoration-current/60 hover:decoration-current'
        : 'text-primary decoration-primary/40 hover:decoration-primary'
    )}>
    {children}
  </a>
);

const Text = ({
  isUser,
  messageClassNames,
  message,
  isSelectable = false,
  sources,
  citations,
  isStreaming = false,
}: IText) => {
  // Citations become marks in the text before it is parsed, and markers once it is.
  const citationMarks = useMemo(() => {
    if (isUser || !citations?.length || !sources?.length) return undefined;
    const numbered = describeSources(sources);
    const targets = new Map<number, CitationTarget>(
      numbered.map(({ number, href, label, host }) => [number, { href, label, host }])
    );
    return {
      numberOf: new Map(numbered.map(({ url, number }) => [url, number])),
      plugins: [...remarkPlugins!, [remarkCitations, { targets }]] as Options['remarkPlugins'],
    };
  }, [isUser, citations, sources]);
  const markdown = useMemo(() => {
    if (isUser) return '';
    const text = message || '';
    return normalizeMath(
      citationMarks && citations
        ? placeCitationMarks(text, citations, citationMarks.numberOf)
        : text
    );
  }, [isUser, message, citations, citationMarks]);
  // Only a reply that starts streaming here fades in from its first words; one opened mid-reply
  // keeps what it has (the message fades in as a whole) and fades only what arrives next.
  const [fadeTracker] = useState(() =>
    createFadeTracker(isStreaming && markdown.length <= MOUNT_FADE_MAX_CHARS ? 0 : markdown.length)
  );
  // Once a reply has streamed here it keeps fading after it finishes: the last text lands in the
  // same update that ends the stream, and words still fading finish instead of snapping in.
  const [hasStreamed, setHasStreamed] = useState(isStreaming);
  if (isStreaming && !hasStreamed) setHasStreamed(true);
  // Renders once more after the stream ends and the last fade is over, so the last block goes
  // back to plain text.
  const [settledRender, setSettledRender] = useState(0);
  useEffect(() => {
    if (isStreaming || !hasStreamed) return;
    const timeout = setTimeout(() => setSettledRender((count) => count + 1), STREAM_FADE_MS);
    return () => clearTimeout(timeout);
  }, [isStreaming, hasStreamed]);
  // Read once, on mount (motion does not follow the setting live); app.css also stops the
  // animation, so turning it on mid-reply still takes effect.
  const reduceMotion = useReducedMotion();
  const rehypePlugins = useMemo<Options['rehypePlugins']>(() => {
    if (!hasStreamed || reduceMotion) return [];
    // settledRender only asks for this read again.
    void settledRender;
    const now = performance.now();
    return [[rehypeStreamFade, { entries: fadeTracker.read(markdown.length, now), now }]];
  }, [hasStreamed, reduceMotion, markdown, fadeTracker, settledRender]);
  // Arrival is recorded once the text is on screen, so a render React drops records nothing.
  useLayoutEffect(() => {
    if (hasStreamed) fadeTracker.record(markdown.length, performance.now());
  }, [hasStreamed, markdown, fadeTracker]);
  // The user's text is shown as typed, never as markdown; only its web links become links.
  const userParts = useMemo(() => (isUser ? splitWebLinks(message || '') : []), [isUser, message]);

  return (
    <Card
      className={clsx(
        'message min-w-0 max-w-full overflow-hidden rounded-2xl px-3 py-2.5 [overflow-wrap:anywhere] sm:px-4 sm:py-3',
        isSelectable ? 'select-text' : 'select-none pointer-fine:select-text',
        isUser ? 'w-fit' : 'w-full',
        messageClassNames
      )}>
      {isUser ? (
        <p className="whitespace-pre-wrap text-[0.9375rem] leading-6 [overflow-wrap:anywhere]">
          {userParts.map(({ text, href }, index) =>
            href ? (
              <MessageLink key={index} href={href} inBubble>
                {text}
              </MessageLink>
            ) : (
              text
            )
          )}
        </p>
      ) : (
        <ErrorBoundary fallbackRender={fallbackRender}>
          <Markdown
            remarkPlugins={citationMarks?.plugins ?? remarkPlugins}
            rehypePlugins={rehypePlugins}
            components={markdownComponents}>
            {markdown}
          </Markdown>
        </ErrorBoundary>
      )}
    </Card>
  );
};

const fallbackRender = ({}: FallbackProps) => (
  <Alert role="alert">
    <TerminalIcon className="h-4 w-4" />
    <AlertTitle>Error Rendering Message</AlertTitle>
    <AlertDescription>
      <p>Unable to display this message due to an error:</p>
      <p className="text-sm text-muted-foreground mt-2">
        This could be due to invalid markdown formatting or unsupported content in the response. You
        can retry the request or refresh the chat.
      </p>
    </AlertDescription>
  </Alert>
);

export default Text;
