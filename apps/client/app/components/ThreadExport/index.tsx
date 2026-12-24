import type { ReactNode } from 'react';
import { isDrawableImage } from '@/utils';
import { renderToStaticMarkup } from 'react-dom/server';
import clsx from 'clsx';
import { format } from 'date-fns';
import {
  AlertCircleIcon,
  BrainCircuitIcon,
  ChevronDownIcon,
  UserIcon,
  VideoIcon,
} from 'lucide-react';
import { PrismAsync } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/cjs/styles/prism';
import { profiles, supportedModels } from 'utils';

import type { IMessage, IThreads } from '@/store';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import ProfileAvatar from '@/components/ProfileAvatar';
import { ModelLogo } from '@/components/ModelCombobox';
import { MESSAGE_CLASS_NAMES } from '@/components/Thread/message-class-names';
import Text from '@/components/Message/Text';
import ImageAttachment from '@/components/Message/ImageAttachment';
import { loadKatex } from '@/utils/katex';
import FoundImages from '@/components/Message/FoundImages';
import PythonRuns from '@/components/Message/PythonRuns';
import { Sources, UnreadLinks, WebProblemNotice } from '@/components/Message/Sources';
import { StaticExportContext } from '@/components/Message/static-export';
import {
  DARK_MEDIA,
  documentCssRules,
  prismBaseCss,
  prismThemeCss,
  pruneCss,
} from '@/utils/export-css';
import {
  formatDuration,
  formatSpeed,
  formatTokens,
  formatUsageTotal,
  getThreadStats,
} from '@/utils/thread-stats';

type Thread = IThreads[number];

/** The class the exported code blocks carry, which scopes the token colors. */
const CODE_SCOPE = '.export-code';

/** The person's own wording is kept: no file of theirs ever names them. */
const USER_NAME = 'You';

const findModel = (name: string) => supportedModels.find((model) => model.name === name);

/** A prompt or reply that failed or never went out was never part of the exchange. */
const isExported = ({ metadata: { requestState } }: IMessage) =>
  requestState !== 'failed' && requestState !== 'unsent';

const chip =
  'inline-flex items-center rounded-full border border-border/70 bg-background/70 px-2.5 py-1 font-medium shadow-sm';

/** The reply's thinking, folded like the chat's, opening without script. */
const Thinking = ({ reasoning }: { reasoning: string }) => (
  <details className="group w-full max-w-[48rem]">
    <summary className="flex min-h-8 w-full cursor-pointer list-none items-center gap-2 rounded-lg border border-border/70 bg-muted/35 px-2.5 py-1.5 text-left text-xs text-muted-foreground group-open:rounded-b-none hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&::-webkit-details-marker]:hidden">
      <BrainCircuitIcon className="size-3.5 shrink-0 text-primary/75" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate font-medium text-foreground/75">Thinking</span>
      <ChevronDownIcon className="size-3.5 shrink-0 group-open:rotate-180" aria-hidden="true" />
    </summary>
    <div className="rounded-b-lg border-x border-b border-border/70 bg-muted/20 px-3 py-2.5 text-xs leading-5 whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
      {reasoning}
    </div>
  </details>
);

const Notice = ({ children, failed = false }: { children: ReactNode; failed?: boolean }) => (
  <Alert
    variant={failed ? 'destructive' : 'default'}
    className={clsx(
      'w-full max-w-[40rem] px-3 py-2 text-xs [&>svg]:top-2.5 [&>svg]:left-3 [&>svg]:size-3.5 [&>svg~*]:pl-5',
      failed
        ? 'border-destructive/30 bg-destructive/5'
        : 'border-border/70 bg-muted/40 text-muted-foreground'
    )}>
    <AlertCircleIcon aria-hidden="true" />
    <AlertDescription>{children}</AlertDescription>
  </Alert>
);

const GeneratedImage = ({ url, alt }: { url: string; alt: string }) => (
  <figure className="w-full min-w-0 max-w-[400px]">
    {url ? (
      <img
        src={url}
        // A caption already says what it shows, so the picture itself isn't read twice.
        alt={alt ? '' : 'Generated image'}
        className="block h-auto w-full rounded-2xl object-contain shadow-xl"
      />
    ) : (
      <div className="flex aspect-square w-full items-center justify-center rounded-2xl border border-border/70 bg-muted/60 text-sm text-muted-foreground">
        Image unavailable
      </div>
    )}
    {/* The model is named below, with the reply's other details. */}
    {alt && (
      <figcaption className="mt-2 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
        {alt}
      </figcaption>
    )}
  </figure>
);

/** Videos are left out: one can weigh tens of megabytes. Its still frame stands in. */
const VideoPlaceholder = ({ thumbnail }: { thumbnail?: string }) =>
  thumbnail ? (
    <figure className="w-full min-w-0 max-w-[400px]">
      <img
        src={thumbnail}
        alt="Still from the video"
        className="block h-auto w-full rounded-2xl object-contain shadow-xl"
      />
      <figcaption className="mt-2 text-xs text-muted-foreground">
        Videos aren&apos;t included in exports.
      </figcaption>
    </figure>
  ) : (
    <p className="flex items-center gap-2 rounded-xl border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      <VideoIcon className="size-4 shrink-0" aria-hidden="true" />
      Video not included in exports
    </p>
  );

const MessageFooter = ({ message, modelLabel }: { message: IMessage; modelLabel?: ReactNode }) => {
  // Pictures and videos have no avatar column to line up with.
  const hasAvatar = message.type === 'text';
  const isUser = message.role === 'user';
  const { usage, timing, timestamp, cancelled, imageUsageUnreported, firecrawlCredits } =
    message.metadata;
  const answerMs = timing && timing.totalMs - (timing.ttftMs ?? 0);
  const speed =
    usage?.outputTokens && answerMs && answerMs > 0
      ? usage.outputTokens / (answerMs / 1000)
      : undefined;
  // One quiet line, as the chat shows it: the total stands out and the rest is detail.
  const details = isUser
    ? []
    : [
        usage?.inputTokens !== undefined && `${usage.inputTokens.toLocaleString()} in`,
        usage?.outputTokens !== undefined && `${usage.outputTokens.toLocaleString()} out`,
        usage?.reasoningTokens !== undefined &&
          `${usage.reasoningTokens.toLocaleString()} thinking`,
        usage?.cachedInputTokens !== undefined &&
          `${usage.cachedInputTokens.toLocaleString()} cached`,
        imageUsageUnreported && 'image not counted',
        firecrawlCredits &&
          `${firecrawlCredits.toLocaleString()} Firecrawl ${firecrawlCredits === 1 ? 'credit' : 'credits'}`,
        timing?.ttftMs !== undefined && `first token ${formatDuration(timing.ttftMs)}`,
        timing && `took ${formatDuration(timing.totalMs)}`,
        speed !== undefined && formatSpeed(speed),
      ].filter((detail): detail is string => Boolean(detail));

  return (
    <div
      className={clsx(
        'flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground',
        isUser ? 'justify-end pt-1.5' : 'justify-start pt-2',
        hasAvatar && (isUser ? 'sm:pr-[4.25rem]' : 'sm:pl-[4.25rem]')
      )}>
      {!isUser && modelLabel && (
        <span className="mb-0.5 flex min-h-7 min-w-0 basis-full items-center">{modelLabel}</span>
      )}
      {!isUser && usage?.totalTokens !== undefined && (
        <span className={clsx(chip, 'border-primary/20 bg-primary/10 text-foreground')}>
          <span className="mr-1 text-[10px] tracking-wide text-muted-foreground uppercase">
            Total:
          </span>
          {usage.totalTokens.toLocaleString()}
        </span>
      )}
      {details.length > 0 && <span className="tabular-nums">{details.join(' · ')}</span>}
      {cancelled && (
        <span className="inline-flex items-center rounded-full border border-muted-foreground/20 bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
          Cancelled
        </span>
      )}
      <time
        dateTime={new Date(timestamp).toISOString()}
        className={clsx('tabular-nums', !isUser && 'basis-full')}>
        {format(timestamp, 'MMM d, yyyy, h:mm a')}
      </time>
    </div>
  );
};

/** One message, drawn as the chat draws it, without its buttons. */
const ExportMessage = ({ message, thread }: { message: IMessage; thread: Thread }) => {
  const isUser = message.role === 'user';
  const isImage = message.type === 'image_url';
  const isVideo = message.type === 'video_url';
  const {
    content,
    reasoning,
    imageAttachments,
    fileAttachments,
    sources,
    foundImages,
    pythonRuns,
    searchQueries,
    citations,
    unreadLinks,
    searchService,
    webProblem,
  } = message;
  const { model, profile, assistantName, finishReason, emptyResponse } = message.metadata;
  const known = profiles.find((item) => item.code === profile);
  const authorName = isUser ? USER_NAME : assistantName || known?.text || 'Assistant';
  const isDemo = Boolean(thread.metadata.isDemo);
  const modelOption = findModel(model);
  // Examples are not a run the reader made, so they name no model, as in the chat.
  const displayModel = isDemo
    ? thread.metadata.demoKeyModel
      ? `Example - ${thread.metadata.demoKeyModel} with an API key`
      : 'Example'
    : modelOption?.text || model;
  const modelLabel = displayModel && (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1">
      {!isDemo && <ModelLogo model={modelOption} fallback={model} className="size-3.5" />}
      <span className="min-w-0 font-mono text-[11px] break-words text-muted-foreground [font-variant-ligatures:none] [overflow-wrap:anywhere]">
        {displayModel}
      </span>
    </span>
  );

  return (
    <article
      className="chat relative my-5 flex w-full min-w-0 rounded-2xl"
      data-role={message.role}
      // Phones hide the name column, so the article says who is speaking.
      aria-label={[
        authorName,
        !isUser && displayModel,
        format(message.metadata.timestamp, 'h:mm a'),
      ]
        .filter(Boolean)
        .join(', ')}>
      <div
        className={clsx(
          'w-full min-w-0',
          isUser ? 'ml-auto max-w-[min(92%,46rem)]' : 'w-full max-w-[52rem]'
        )}>
        <div
          className={clsx(
            'flex w-full min-w-0 items-start gap-2 overflow-hidden sm:gap-3',
            isUser && 'flex-row-reverse'
          )}>
          {!isImage && !isVideo && (
            <div className="hidden w-14 shrink-0 flex-col items-center justify-center gap-1 sm:flex">
              {isUser ? (
                <span className="flex size-10 items-center justify-center overflow-hidden rounded-full border border-border bg-muted text-muted-foreground">
                  <UserIcon className="size-5" aria-hidden="true" />
                </span>
              ) : (
                <ProfileAvatar profile={isDemo || !known ? 'normal' : known.code} />
              )}
              <span className="line-clamp-2 w-14 text-center text-[11px] leading-[14px] text-muted-foreground [overflow-wrap:anywhere]">
                {authorName}
              </span>
            </div>
          )}
          {message.type === 'image_url' ? (
            <GeneratedImage url={message.image_url.url} alt={message.image_url.alt} />
          ) : message.type === 'video_url' ? (
            <VideoPlaceholder thumbnail={message.video_url.thumbnail} />
          ) : (
            <div
              className={clsx(
                'flex min-w-0 flex-col gap-2',
                isUser ? 'items-end' : 'items-start',
                isUser && imageAttachments?.length
                  ? 'w-fit max-w-full rounded-2xl bg-muted/30 p-1.5'
                  : 'w-full'
              )}>
              {!isUser && reasoning && <Thinking reasoning={reasoning} />}
              {!isUser && foundImages?.length ? (
                <FoundImages messageId={message.id} images={foundImages} />
              ) : null}
              {!isUser && pythonRuns?.length ? <PythonRuns runs={pythonRuns} /> : null}
              {content && (
                <Text
                  isUser={isUser}
                  isSelectable
                  messageClassNames={MESSAGE_CLASS_NAMES[message.role]}
                  message={content}
                  sources={sources}
                  citations={citations}
                />
              )}
              {[...(imageAttachments ?? []), ...(fileAttachments ?? [])].map((attachment) => (
                <ImageAttachment
                  key={attachment.id}
                  attachment={attachment}
                  // No viewer to open in a file, so pictures show at full size.
                  compact={!isDrawableImage(attachment)}
                />
              ))}
              {!isUser && (sources?.length || searchQueries?.length) ? (
                <Sources
                  sources={sources ?? []}
                  queries={searchQueries ?? []}
                  service={searchService}
                />
              ) : null}
              {!isUser && unreadLinks?.length ? (
                <UnreadLinks urls={unreadLinks} sources={sources} />
              ) : null}
              {!isUser && webProblem ? <WebProblemNotice problem={webProblem} /> : null}
              {!isUser && finishReason === 'length' && (
                <Notice>Reply stopped at the reply limit.</Notice>
              )}
              {!isUser && finishReason === 'content-filter' && (
                <Notice>Response shortened by the provider&apos;s safety filter.</Notice>
              )}
              {!isUser && finishReason === 'error' && (
                <Notice failed>Response generation failed.</Notice>
              )}
              {!isUser && !content.trim() && !imageAttachments?.length && emptyResponse && (
                <Alert className="w-full max-w-[40rem] border-border bg-muted/50">
                  <AlertTitle>No visible answer</AlertTitle>
                  <AlertDescription>
                    The model finished the request but did not return answer text.
                  </AlertDescription>
                </Alert>
              )}
            </div>
          )}
        </div>
        <MessageFooter message={message} modelLabel={modelLabel} />
      </div>
    </article>
  );
};

const ExportHeader = ({ name, messages }: { name: string; messages: IMessage[] }) => {
  const stats = getThreadStats(messages);
  return (
    <header className="mb-8 border-b border-border pb-6">
      <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">{name}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Exported from PolyChat on {format(new Date(), 'MMMM d, yyyy')} ·{' '}
        {messages.length === 1 ? '1 message' : `${messages.length} messages`}
      </p>
      {stats.replies > 0 && (
        <p className="mt-3 flex flex-wrap gap-1.5 text-xs text-muted-foreground">
          <span className={chip}>{formatUsageTotal(stats)}</span>
          {stats.reasoningTokens > 0 && (
            <span className={chip}>{formatTokens(stats.reasoningTokens)} thinking</span>
          )}
          {stats.averageTokensPerSecond !== undefined && (
            <span className={chip}>Average {formatSpeed(stats.averageTokensPerSecond)}</span>
          )}
          {stats.medianTtftMs !== undefined && (
            <span className={chip}>First token in {formatDuration(stats.medianTtftMs)}</span>
          )}
        </p>
      )}
    </header>
  );
};

// Each message renders on its own, so a prefix keeps the ids React makes unique in the page.
const renderStatic = (node: ReactNode, identifierPrefix: string) =>
  renderToStaticMarkup(<StaticExportContext.Provider value>{node}</StaticExportContext.Provider>, {
    identifierPrefix,
  });

/** A message the renderer could not draw, kept as its plain text so nothing is lost. */
const fallbackMarkup = (message: IMessage) =>
  renderToStaticMarkup(
    <article className="chat my-5 rounded-2xl border border-border p-4">
      <p className="mb-2 text-xs text-muted-foreground">
        {message.role === 'user' ? USER_NAME : message.metadata.model}
      </p>
      <pre className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{message.content}</pre>
    </article>
  );

/**
 * The chat's highlighter loads its grammars the first time a code block shows. Loading them first
 * lets the one render pass color every block; if they can't load, the code stays plain.
 */
const preloadHighlighter = (messages: IMessage[]) =>
  messages.some(({ content, pythonRuns }) => pythonRuns?.length || /```|~~~/.test(content))
    ? (PrismAsync as unknown as { preload: () => Promise<void> }).preload().catch(() => undefined)
    : undefined;

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/**
 * Puts every picture into the page, so the file opens offline and needs no app files: logos,
 * generated images and the pictures in replies. One that cannot be fetched keeps its address.
 */
const embedImages = async (root: ParentNode) => {
  const images = Array.from(root.querySelectorAll('img[src]'));
  const sources = new Set(
    images.map((image) => image.getAttribute('src')!).filter((src) => !src.startsWith('data:'))
  );
  const embedded = new Map<string, string>();
  await Promise.all(
    [...sources].map(async (src) => {
      try {
        // A host that never answers must not hold the export forever.
        const response = await fetch(src, { signal: AbortSignal.timeout(10_000) });
        if (response.ok) embedded.set(src, await readAsDataUrl(await response.blob()));
      } catch {
        // A remote picture that refuses to be fetched stays a link to it.
      }
    })
  );
  for (const image of images) {
    const data = embedded.get(image.getAttribute('src')!);
    if (data) image.setAttribute('src', data);
    image.removeAttribute('loading');
  }
};

const usedClasses = (root: ParentNode) =>
  new Set(
    Array.from(root.querySelectorAll('[class]')).flatMap((element) =>
      (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
    )
  );

/** Undoes the app's page-level choices that only suit an app: a document reads and selects freely. */
const DOCUMENT_CSS = [
  'html,body{overscroll-behavior:auto}',
  'body{user-select:text;-webkit-user-select:text;overflow-x:visible}',
  'summary{cursor:pointer}',
  // On paper nothing scrolls or folds: long code wraps, wide tables show, thinking prints open.
  '@media print{',
  '.export-code *,.export-code{overflow:visible!important}',
  '.export-code code{white-space:pre-wrap!important;overflow-wrap:anywhere}',
  // The code panel sizes itself to its longest line on screen; paper wraps instead.
  '.export-code div{min-width:0!important;contain:none!important}',
  'pre{max-height:none!important;overflow:visible!important;white-space:pre-wrap!important;overflow-wrap:anywhere}',
  'table,table *{overflow:visible!important}',
  'details::details-content{content-visibility:visible;display:block}',
  'details,figure,pre{break-inside:avoid}',
  // Printers drop backgrounds, which would leave the prompt's white text on white.
  '[data-role=user] .bg-primary{print-color-adjust:exact;-webkit-print-color-adjust:exact}',
  '}',
].join('');

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * The chat as one HTML file that looks like PolyChat and runs no script: thinking and sources
 * fold open with `<details>`, code is highlighted ahead of time, formulas are MathML, and pictures
 * are embedded. Light or dark follows the reader's system. A content security policy forbids any
 * script, so nothing in a reply can run when the file is opened.
 */
export const renderThreadHtml = async ({
  name,
  thread,
  messages,
}: {
  name: string;
  thread: Thread;
  messages: readonly IMessage[];
}) => {
  const exported = messages.filter(isExported);
  await Promise.all([
    preloadHighlighter(exported),
    exported.some(({ content }) => /\$|\\\(|\\\[/.test(content))
      ? loadKatex().catch(() => undefined)
      : undefined,
  ]);

  const body = [
    renderStatic(<ExportHeader name={name} messages={exported} />, 'h-'),
    ...exported.map((message, index) => {
      try {
        return renderStatic(<ExportMessage message={message} thread={thread} />, `m${index}-`);
      } catch {
        return fallbackMarkup(message);
      }
    }),
  ].join('');

  const page = new DOMParser().parseFromString(
    `<main class="mx-auto w-full max-w-[60rem] px-4 py-10 sm:px-6">${body}</main>`,
    'text/html'
  );
  await embedImages(page.body);

  const used = usedClasses(page.body);
  ['bg-background', 'text-foreground', 'font-sans', 'antialiased'].forEach((name) =>
    used.add(name)
  );
  const css = [
    pruneCss(documentCssRules(document.styleSheets), {
      classes: used,
      matches: (selector) =>
        page.documentElement.matches(selector) || Boolean(page.querySelector(selector)),
    }),
    prismBaseCss(oneLight, CODE_SCOPE),
    prismThemeCss(oneLight, CODE_SCOPE),
    `${DARK_MEDIA}{${prismBaseCss(oneDark, CODE_SCOPE)}${prismThemeCss(oneDark, CODE_SCOPE)}}`,
    DOCUMENT_CSS,
  ].join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#f4f6fb" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#080d16" media="(prefers-color-scheme: dark)">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline'">
<meta name="generator" content="PolyChat">
<title>${escapeHtml(name)}</title>
<style>${css}</style>
</head>
<body class="bg-background text-foreground font-sans antialiased">
${page.body.innerHTML}
</body>
</html>
`;
};
