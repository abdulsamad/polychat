import type { ReactNode } from 'react';
import { isDrawableImage, readFileAsDataUrl } from '@/utils';
import { renderToStaticMarkup } from 'react-dom/server';
import clsx from 'clsx';
import { format } from 'date-fns';
import {
  AlertCircleIcon,
  ChevronDownIcon,
  ListIcon,
  PlayIcon,
  UserIcon,
  VideoIcon,
} from 'lucide-react';
import { PrismAsync } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/cjs/styles/prism';
import {
  POLYCHAT_APP_URL,
  profiles,
  supportedModels,
  type ImageAttachment as Attachment,
} from 'utils';

import type { IMessage, IThreads } from '@/store';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import ProfileAvatar from '@/components/ProfileAvatar';
import { ModelLogo } from '@/components/ModelCombobox';
import { MESSAGE_CLASS_NAMES } from '@/components/Thread/message-class-names';
import Text from '@/components/Message/Text';
import ImageAttachment from '@/components/Message/ImageAttachment';
import { loadKatex } from '@/utils/katex';
import FoundImages from '@/components/Message/FoundImages';
import { PictureLink, SITE_PICTURE_ATTRIBUTE } from '@/components/Message/MessageImage';
import ReplySteps, { RunResults } from '@/components/Message/ReplySteps';
import {
  PicturesLeftOutNotice,
  ProjectSearchNotice,
  Sources,
  UnreadLinks,
  WebProblemNotice,
} from '@/components/Message/Sources';
import { StaticExportContext } from '@/components/Message/static-export';
import {
  DARK_MEDIA,
  documentCssRules,
  prismBaseCss,
  prismThemeCss,
  pruneCss,
} from '@/utils/export-css';
import { anySignal } from '@/utils/firecrawl';
import { decodeDataUrl } from '@/utils/data-url';
import { EXPORT_FOLDER, nameFolderFiles } from '@/utils/export-folder';
import { getReplyAnswer } from '@/utils/reply-steps';
import { getExportedThinking, getExportFileName } from '@/utils/thread-export';
import { getMissingFiles, isPointer } from '@/utils/stored-files';
import { createZip } from '@/utils/zip';
import { DRAWING_CSS, drawFigures, type Drawings } from './draw';
import { FULL_SIZE_CSS, FullSize } from './FullSize';
import { createPictureReader, type PictureReader } from './pictures';

type Thread = IThreads[number];

/** The class the exported code blocks carry, which scopes the token colors. */
const CODE_SCOPE = '.export-code';

/** The person's own wording is kept: no file of theirs ever names them. */
const USER_NAME = 'You';

const findModel = (name: string) => supportedModels.find((model) => model.name === name);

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

const isWebAddress = (url: string) => /^https?:\/\//i.test(url);

const GeneratedImage = ({ url, alt }: { url: string; alt: string }) => {
  if (isWebAddress(url)) return <PictureLink src={url} alt={alt || 'Generated image'} />;
  return (
    <figure className="w-full min-w-0 max-w-[400px]">
      {url ? (
        <FullSize label="Open the picture full size">
          <img
            src={url}
            // A caption already says what it shows, so the picture itself isn't read twice.
            alt={alt ? '' : 'Generated image'}
            className="block h-auto w-full rounded-2xl object-contain shadow-xl"
          />
        </FullSize>
      ) : (
        <div className="flex aspect-square w-full items-center justify-center rounded-2xl border border-border/70 bg-muted/60 px-4 text-center text-sm text-muted-foreground">
          This picture was missing when the chat was exported.
        </div>
      )}
      {/* The model is named below, with the reply's other details. */}
      {alt && (
        <figcaption
          dir="auto"
          className="mt-2 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
          {alt}
        </figcaption>
      )}
    </figure>
  );
};

/** Videos are left out: one can weigh tens of megabytes. Its still frame stands in. */
const VideoPlaceholder = ({ thumbnail }: { thumbnail?: string }) =>
  thumbnail && !isWebAddress(thumbnail) ? (
    <figure className="w-full min-w-0 max-w-[400px]">
      <div className="relative w-fit max-w-full overflow-hidden rounded-2xl shadow-xl">
        <img
          src={thumbnail}
          alt="Still from the video"
          className="block h-auto w-full object-contain"
        />
        <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
          <span className="export-play flex size-14 items-center justify-center rounded-full bg-black/60 text-white">
            <PlayIcon className="size-6 fill-current" />
          </span>
        </span>
      </div>
      <figcaption className="mt-2 text-xs text-muted-foreground">Video not included</figcaption>
    </figure>
  ) : (
    <p className="flex items-center gap-2 rounded-xl border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      <VideoIcon className="size-4 shrink-0" aria-hidden="true" />
      Video not included
    </p>
  );

const MessageFooter = ({
  message,
  anchor,
  authorName,
  modelLabel,
}: {
  message: IMessage;
  anchor: string;
  authorName: string;
  modelLabel?: ReactNode;
}) => {
  // Pictures and videos have no avatar column to line up with, or to name who made them.
  const hasAvatar = message.type === 'text';
  const isUser = message.role === 'user';
  const { timestamp, cancelled } = message.metadata;

  return (
    <div
      className={clsx(
        'export-details flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground',
        isUser ? 'justify-end pt-1.5' : 'justify-start pt-2',
        hasAvatar && (isUser ? 'sm:pr-[4.25rem]' : 'sm:pl-[4.25rem]')
      )}>
      {!isUser && (
        <span className="mb-0.5 flex min-h-7 min-w-0 basis-full flex-wrap items-center gap-x-2">
          <span
            dir="auto"
            className={clsx(
              'min-w-0 text-[11px] font-medium [overflow-wrap:anywhere]',
              hasAvatar && 'sm:hidden'
            )}>
            {authorName}
          </span>
          {modelLabel}
        </span>
      )}
      {cancelled && (
        <span className="inline-flex items-center rounded-full border border-muted-foreground/20 bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
          Cancelled
        </span>
      )}
      <a
        href={`#${anchor}`}
        title="Link to this message"
        className="relative rounded-sm tabular-nums pointer-coarse:after:absolute pointer-coarse:after:-inset-x-2 pointer-coarse:after:-inset-y-3.5 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <time dateTime={new Date(timestamp).toISOString()}>
          {format(timestamp, 'MMM d, yyyy, h:mm a')}
        </time>
      </a>
    </div>
  );
};

/** Where the attached files go: in the page, in a folder beside it (then both are one zip), or out. */
export type FilesChoice = 'page' | 'folder' | 'none';

/** What a file holds is the person's choice, made in the window that saves it. */
interface PageChoices {
  files: FilesChoice;
  includeThinking: boolean;
}

interface ExportMessageProps extends PageChoices {
  message: IMessage;
  thread: Thread;
  /** Its place in the file, for links. The chat's own ids stay out of it. */
  anchor: string;
}

/** One message, drawn as the chat draws it, without its buttons. */
const ExportMessage = ({ message, thread, anchor, files, includeThinking }: ExportMessageProps) => {
  const isUser = message.role === 'user';
  const isImage = message.type === 'image_url';
  const isVideo = message.type === 'video_url';
  const {
    content,
    imageAttachments,
    fileAttachments,
    sources,
    foundImages,
    pythonRuns,
    searchQueries,
    firecrawlQueries,
    citations,
    unreadLinks,
    searchService,
    webProblem,
    arePicturesLeftOut,
    projectSearch,
  } = message;
  const { model, profile, assistantName, finishReason, emptyResponse, requestState } =
    message.metadata;
  const answer = getReplyAnswer({ content, pythonRuns, citations, projectSearch });
  const thinking = includeThinking ? getExportedThinking(message) : undefined;
  const known = profiles.find((item) => item.code === profile);
  // "Normal" and "Custom" are settings of the app, and say nothing to someone who has only the file.
  const isNamed = known && known.code !== 'normal' && known.code !== 'custom';
  const authorName = isUser ? USER_NAME : assistantName || (isNamed && known.text) || 'Assistant';
  const isDemo = Boolean(thread.metadata.isDemo);
  const modelOption = findModel(model);
  // Examples are not a run the reader made, so they say so, as in the chat.
  const displayModel = isDemo
    ? thread.metadata.demoKeyModel
      ? `Example - ${thread.metadata.demoKeyModel} with an API key`
      : modelOption
        ? `Example - ${modelOption.text}`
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
      id={anchor}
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
            'flex w-full min-w-0 items-start gap-2 sm:gap-3',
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
              <span
                dir="auto"
                className="line-clamp-2 w-14 text-center text-[11px] leading-[14px] text-muted-foreground [overflow-wrap:anywhere]">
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
                  ? 'w-fit max-w-full rounded-2xl bg-muted/30 p-1.5 has-[.message_figure]:w-full'
                  : 'w-full'
              )}>
              {!isUser && (
                <ReplySteps runs={pythonRuns} reasoning={thinking} lines={answer.lines} />
              )}
              {!isUser && foundImages?.length ? (
                <FoundImages messageId={message.id} images={foundImages} />
              ) : null}
              {!isUser && pythonRuns?.length ? <RunResults runs={pythonRuns} /> : null}
              {answer.text && (
                <Text
                  isUser={isUser}
                  isSelectable
                  messageClassNames={MESSAGE_CLASS_NAMES[message.role]}
                  message={answer.text}
                  sources={sources}
                  citations={answer.citations}
                  projectSources={projectSearch?.sources}
                  projectCitations={answer.projectCitations}
                />
              )}
              {[...(imageAttachments ?? []), ...(fileAttachments ?? [])].map((attachment) => {
                const isPicture = isDrawableImage(attachment);
                const isApart = !isPicture && files !== 'page' && !isPointer(attachment);
                return (
                  <ImageAttachment
                    key={attachment.id}
                    attachment={isApart ? { ...attachment, dataUrl: '' } : attachment}
                    compact={!isPicture}
                    // `putInFolder` left the name where the content was, or nothing for a damaged file.
                    isLeftOut={isApart && (files === 'none' || !attachment.dataUrl)}
                    folderName={
                      isApart && files === 'folder' ? attachment.dataUrl || undefined : undefined
                    }
                  />
                );
              })}
              {!isUser && (
                <Sources
                  sources={sources}
                  queries={searchQueries}
                  firecrawlQueries={firecrawlQueries}
                  service={searchService}
                  projectSearch={projectSearch}
                />
              )}
              {!isUser && unreadLinks?.length ? (
                <UnreadLinks urls={unreadLinks} sources={sources} />
              ) : null}
              {!isUser && webProblem ? <WebProblemNotice problem={webProblem} /> : null}
              {!isUser && projectSearch?.problem ? (
                <ProjectSearchNotice problem={projectSearch.problem} />
              ) : null}
              {!isUser && arePicturesLeftOut ? <PicturesLeftOutNotice /> : null}
              {!isUser && requestState === 'streaming' && (
                <Notice>This reply was still being written when the chat was exported.</Notice>
              )}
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
        <MessageFooter
          message={message}
          anchor={anchor}
          authorName={authorName}
          modelLabel={modelLabel}
        />
      </div>
    </article>
  );
};

const ExportHeader = ({ name, messages }: { name: string; messages: readonly IMessage[] }) => (
  <header className="mb-8 border-b border-border pb-6">
    <h1
      dir="auto"
      className="text-2xl font-semibold tracking-tight text-balance [overflow-wrap:anywhere] sm:text-3xl">
      {name}
    </h1>
    <p className="mt-2 text-sm text-muted-foreground">
      Exported from PolyChat on {format(new Date(), 'MMMM d, yyyy')} ·{' '}
      {messages.length === 1 ? '1 message' : `${messages.length} messages`}
    </p>
  </header>
);

/** From this many prompts up, the page starts with a list of them. */
const MIN_LISTED_PROMPTS = 5;

/** A prompt in one line. One without text goes by what is attached. */
const describePrompt = ({ content, imageAttachments = [], fileAttachments = [] }: IMessage) => {
  const text = content.trim().replace(/\s+/g, ' ');
  // By code point, so no character is cut in half.
  if (text) return text.length > 140 ? `${Array.from(text).slice(0, 140).join('')}...` : text;
  return [...imageAttachments, ...fileAttachments].map(({ name }) => name).join(', ') || 'Prompt';
};

const ContentsList = ({ prompts }: { prompts: { anchor: string; text: string }[] }) => (
  <nav aria-label="In this chat" className="export-contents mb-8">
    <details className="group rounded-xl border border-border/70 bg-muted/35">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        <ListIcon className="size-4 shrink-0 text-primary/75" aria-hidden="true" />
        <span className="min-w-0 flex-1 font-medium">In this chat</span>
        <ChevronDownIcon
          className="size-4 shrink-0 text-muted-foreground group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <ol className="px-1.5 pb-1.5 text-sm">
        {prompts.map(({ anchor, text }) => (
          <li key={anchor}>
            <a
              href={`#${anchor}`}
              dir="auto"
              className="line-clamp-2 rounded-lg px-2 py-1.5 text-muted-foreground [overflow-wrap:anywhere] hover:bg-accent/45 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:py-2.5">
              {text}
            </a>
          </li>
        ))}
      </ol>
    </details>
  </nav>
);

const ExportFooter = () => (
  <footer className="mt-10 border-t border-border pt-4 text-xs leading-5 text-muted-foreground">
    This page is a copy and won&apos;t change. AI can make mistakes, so check what matters. Made
    with{' '}
    <a
      href={POLYCHAT_APP_URL}
      target="_blank"
      rel="noreferrer noopener"
      className="font-medium text-primary underline underline-offset-4">
      PolyChat
    </a>
    .
  </footer>
);

// Each message renders on its own, so a prefix keeps the ids React makes unique in the page.
const renderStatic = (node: ReactNode, identifierPrefix: string, drawings: Drawings) =>
  renderToStaticMarkup(
    <StaticExportContext.Provider value={{ drawings }}>{node}</StaticExportContext.Provider>,
    { identifierPrefix }
  );

/** A message the renderer could not draw, kept as its plain text. The window says so. */
const fallbackMarkup = (message: IMessage, anchor: string) =>
  renderToStaticMarkup(
    <article id={anchor} className="chat my-5 rounded-2xl border border-border p-4">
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
const preloadHighlighter = (messages: readonly IMessage[]) =>
  messages.some(({ content, pythonRuns }) => pythonRuns?.length || /```|~~~/.test(content))
    ? (PrismAsync as unknown as { preload: () => Promise<void> }).preload().catch(() => undefined)
    : undefined;

/**
 * Keeps pictures and files out of the markup while it is made: a chat can hold hundreds of
 * megabytes of them, and parsing that would stall the page. The mark is random, so nothing written
 * in the chat can name one.
 */
const createStash = () => {
  const mark = `stash-${crypto.randomUUID()}-`;
  const contents = new Map<string, string>();
  const originals = new Map<string, string>();
  return {
    put: (dataUrl: string) => {
      const known = contents.get(dataUrl);
      if (known) return known;
      const head = /^data:[\w.+-]+\/[\w.+-]+(?:;[\w.+-]+=[\w.+-]+)*;base64,/i.exec(dataUrl)?.[0];
      if (!head || /[^A-Za-z0-9+/=\s]/.test(dataUrl.slice(head.length))) return dataUrl;
      const token = `${head}${mark}${contents.size}-`;
      contents.set(dataUrl, token);
      originals.set(token, dataUrl);
      return token;
    },
    get: (token: string) => originals.get(token),
    /** The page in parts, with what was put away back in its place. */
    unpack: (html: string) => {
      const kept = [...contents.keys()];
      const parts = html.split(new RegExp(`${mark}(\\d+)-`));
      return parts.map((part, index) =>
        index % 2 ? kept[Number(part)].slice(kept[Number(part)].indexOf(',') + 1) : part
      );
    },
  };
};

type Stash = ReturnType<typeof createStash>;

const stashMedia = (message: IMessage, { put }: Stash): IMessage => {
  const stashAll = (list?: Attachment[]) =>
    list?.map((file) => (file.dataUrl ? { ...file, dataUrl: put(file.dataUrl) } : file));
  const stashed = {
    ...message,
    imageAttachments: stashAll(message.imageAttachments),
    fileAttachments: stashAll(message.fileAttachments),
  };
  if (stashed.type === 'image_url') {
    stashed.image_url = { ...stashed.image_url, url: put(stashed.image_url.url) };
  } else if (stashed.type === 'video_url' && stashed.video_url.thumbnail) {
    stashed.video_url = { ...stashed.video_url, thumbnail: put(stashed.video_url.thumbnail) };
  }
  return stashed;
};

/**
 * Puts the pictures still named by an address into the page: logos, and those in replies. One that
 * can't be read becomes a line with a link, so the file never loads anything.
 */
const embedPictures = async (page: Document, reader: PictureReader, stash: Stash) => {
  await Promise.all(
    Array.from(page.querySelectorAll('img')).map(async (image) => {
      image.removeAttribute('loading');
      const src = image.getAttribute('src') ?? '';
      if (/^data:/i.test(src)) {
        setPictureSize(image, reader.getSize(stash.get(src) ?? src));
        return;
      }
      const picture = src ? await reader.read(src) : undefined;
      const figure = image.closest(`[${SITE_PICTURE_ATTRIBUTE}]`);
      if (picture && (picture.size || !figure)) {
        image.setAttribute('src', stash.put(picture.dataUrl));
        if (figure) setPictureSize(image, picture.size);
      } else if (figure) {
        figure.outerHTML = renderToStaticMarkup(
          <PictureLink src={new URL(src, window.location.href).href} alt={image.alt} />
        );
      } else image.remove();
    })
  );
};

/** The page keeps a picture's place before it is drawn, and while it is open full size. */
const setPictureSize = (image: Element, size?: { width: number; height: number }) => {
  if (!size) return;
  const { width, height } = size;
  image.setAttribute('width', `${width}`);
  image.setAttribute('height', `${height}`);
  const holder = image.closest<HTMLElement>('.full-size');
  holder?.style.setProperty('--full-size-width', `${width}px`);
  holder?.style.setProperty('--full-size-ratio', `${width} / ${height}`);
};

const RIGHT_TO_LEFT =
  /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;

/** Which way a block reads, by its first letter outside code. Nothing for one without letters. */
const getDirection = (block: Element) => {
  const walker = block.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const { parentElement, nodeValue } = walker.currentNode;
    const letter = /\p{L}/u.exec(nodeValue ?? '')?.[0];
    if (letter && !parentElement?.closest('code,pre,math')) {
      return RIGHT_TO_LEFT.test(letter) ? 'rtl' : 'ltr';
    }
  }
  return undefined;
};

/**
 * Lists, quotes and tables of Arabic or Hebrew start at the right. Their text finds its own way in
 * CSS. `dir="auto"` can't do it: it takes code for text.
 */
const setDirections = (page: Document) => {
  for (const block of page.querySelectorAll<HTMLElement>('.message :is(ul,ol,blockquote,table)')) {
    const direction = getDirection(block);
    // A table's holder scrolls, so it starts at the first column.
    const target = (block.matches('table') && block.parentElement) || block;
    if (direction === 'rtl' || (direction && block.closest('[dir=rtl]'))) target.dir = direction;
  }
};

/** What paper keeps on one page. A longer block would leave the page before it half empty. */
const MAX_WHOLE_LINES = 25;
const MAX_WHOLE_ROWS = 7;
const MAX_WHOLE_TEXT = 1500;

const keepShortBlocksWhole = (page: Document) => {
  for (const block of page.querySelectorAll('figure')) {
    const isShort = block.matches('.export-code')
      ? block.querySelector('.drawn-diagram') ||
        (block.querySelector('code')?.textContent ?? '').split('\n').length <= MAX_WHOLE_LINES
      : block.querySelectorAll('tr').length <= MAX_WHOLE_ROWS;
    if (isShort) block.classList.add('print-whole');
  }
  for (const fold of page.querySelectorAll('details')) {
    if ((fold.textContent ?? '').length <= MAX_WHOLE_TEXT) fold.classList.add('print-whole');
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
  '.chat{scroll-margin-top:1rem}',
  // Each line of text reads its own way, by its first letter outside code.
  '.message :is(h1,h2,h3,h4,h5,h6,p,li,th,td),.whitespace-pre-wrap{unicode-bidi:plaintext}',
  'pre,code,math,.export-code{direction:ltr}',
  '.export-code,pre{text-align:left}',
  ':not(pre)>code{unicode-bidi:isolate}',
  '[dir=rtl]:is(ul,ol){padding-left:0;padding-right:1.5rem}',
  '[dir=rtl]>li{padding-left:0;padding-right:.25rem;text-align:right}',
  '.message blockquote{padding-right:1rem}',
  'blockquote[dir=rtl]{border-left:0;border-right:2px solid hsl(var(--primary)/.7)}',
  '[dir=rtl]>table :is(th,td){text-align:right}',
  // Chromium stretches brackets only with a math font it is given by name.
  'math{font-family:"STIX Two Math","Cambria Math","Latin Modern Math",math}',
  // The app's shade over the edge of a wide table (`app.css`), which comes without its keyframes.
  '.message div[dir=rtl]:has(>table)::after{background:linear-gradient(to right,hsl(var(--foreground)/.2),transparent)!important}',
  '@keyframes more-columns{0%,85%{opacity:1}100%{opacity:0}}',
  // Long thinking in a step (`ExportedThinking`), cut to six lines as in the app.
  '@media screen{',
  '.export-cut:not(:has(:checked))>p{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:6;height:7.5rem;overflow:hidden}',
  '.export-cut>label{margin-top:.25rem;overflow:clip}',
  '.export-cut:has(:checked)>label{height:0;margin-top:0;visibility:hidden}',
  '}',
  // Folds move as the app's do (`.collapse-content`), and never on paper. Browsers that can't
  // animate to a height of `auto` only fade.
  '@media screen and (prefers-reduced-motion:no-preference){',
  'details{interpolate-size:allow-keywords}',
  'details::details-content{display:flow-root;height:0;opacity:0;overflow:clip}',
  'details[open]::details-content{height:auto;opacity:1;overflow:visible}',
  // Only for a press on the fold itself: find in page and links open one too, and scroll at once
  // to a place that has to be there already.
  'details:has(>summary:is(:hover,:focus))::details-content{transition:height .16s cubic-bezier(.23,1,.32,1),opacity .16s cubic-bezier(.23,1,.32,1),content-visibility .16s allow-discrete}',
  // Cut only while moving, so an open fold never clips focus rings.
  'details[open]:has(>summary:is(:hover,:focus))::details-content{transition-duration:.2s,.2s,.2s,0s;transition-property:height,opacity,content-visibility,overflow;transition-delay:0s,0s,0s,.2s;transition-behavior:normal,normal,allow-discrete,allow-discrete}',
  '.export-cut>p{interpolate-size:allow-keywords;overflow:clip;transition:height .2s cubic-bezier(.23,1,.32,1)}',
  '.export-cut>label{transition:height .2s cubic-bezier(.23,1,.32,1),margin-top .2s cubic-bezier(.23,1,.32,1)}',
  // A reply's steps grow by their row: Safari closes the way above without gliding.
  '.export-fold::details-content{display:grid;grid-template-rows:0fr;height:auto;overflow:visible}',
  '.export-fold[open]::details-content{grid-template-rows:1fr}',
  '.export-fold>div{min-width:0;min-height:0;overflow:clip}',
  // Safari drops what is inside as a fold closes, so it stays, unseen, while the heading is pressed.
  '.export-fold:has(>summary:is(:hover,:focus))::details-content{content-visibility:visible;transition:grid-template-rows .16s cubic-bezier(.23,1,.32,1),opacity .16s cubic-bezier(.23,1,.32,1)}',
  '.export-fold[open]:has(>summary:is(:hover,:focus))::details-content{transition:grid-template-rows .2s cubic-bezier(.23,1,.32,1),opacity .2s cubic-bezier(.23,1,.32,1)}',
  '.export-fold:not([open]):has(>summary:is(:hover,:focus))>div{visibility:hidden;transition:visibility .16s}',
  'summary>svg{transition:rotate .15s}',
  '.drawn-toggle::before{transition:transform .15s}',
  '}',
  // On paper nothing scrolls or folds: long code wraps, wide tables show, thinking prints open.
  '@media print{',
  '@page{margin:1.6cm}',
  'main{max-width:none!important;padding:0!important}',
  '.export-contents,.export-cut>label,a[download]{display:none}',
  // Printers turn shadows into gray boxes.
  '*{box-shadow:none!important;text-shadow:none!important}',
  '.export-code *,.export-code{overflow:visible!important}',
  '.export-code code{white-space:pre-wrap!important;overflow-wrap:anywhere}',
  // The code panel sizes itself to its longest line on screen; paper wraps instead.
  '.export-code div{min-width:0!important;contain:none!important}',
  'pre{max-height:none!important;overflow:visible!important;white-space:pre-wrap!important;overflow-wrap:anywhere}',
  'table,table *{overflow:visible!important}',
  'details::details-content{content-visibility:visible;display:block}',
  // Only what always fits on a page: keeping a longer block whole leaves the page before it empty.
  'tr,img,summary,.print-whole{break-inside:avoid}',
  'h1,h2,h3,h4,h5,h6,summary,figcaption:first-child,.export-code>:first-child{break-after:avoid}',
  '.export-details{break-before:avoid}',
  'p,li,blockquote{orphans:3;widows:3}',
  '.full-size-content>img{max-height:16cm!important;width:auto!important;max-width:100%!important}',
  // Lower than a page, or a tall diagram would leave most of the one before it empty.
  '.drawn-image img{max-height:15cm!important}',
  // Printers drop backgrounds, which would leave the prompt's white text on white.
  '[data-role=user] .bg-primary,.export-play{print-color-adjust:exact;-webkit-print-color-adjust:exact}',
  '}',
].join('');

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

interface RenderOptions extends PageChoices {
  name: string;
  thread: Thread;
  messages: readonly IMessage[];
  drawings: Drawings;
  /** Reads the pictures an address names. One reader keeps what it read for the next render. */
  pictures: PictureReader;
  signal: AbortSignal;
}

/**
 * The chat as one HTML file that looks like PolyChat and runs no script: thinking and sources
 * fold open with `<details>`, code is highlighted ahead of time, formulas are MathML, and pictures
 * are embedded. Light or dark follows the reader's system. A content security policy forbids any
 * script and any address, so nothing in a reply can run or load when the file is opened.
 */
const renderThreadHtml = async ({
  name,
  thread,
  messages,
  drawings,
  files,
  includeThinking,
  signal,
  pictures,
}: RenderOptions) => {
  await Promise.all([
    preloadHighlighter(messages),
    messages.some(({ content }) => /\$|\\\(|\\\[/.test(content))
      ? loadKatex().catch(() => undefined)
      : undefined,
  ]);

  const stash = createStash();
  const anchorOf = (index: number) => `message-${index + 1}`;
  const prompts = messages.flatMap((message, index) =>
    message.role === 'user' ? [{ anchor: anchorOf(index), text: describePrompt(message) }] : []
  );
  const body = [renderToStaticMarkup(<ExportHeader name={name} messages={messages} />)];
  if (prompts.length >= MIN_LISTED_PROMPTS) {
    body.push(renderToStaticMarkup(<ContentsList prompts={prompts} />));
  }
  let plainMessages = 0;
  let pausedAt = performance.now();
  for (const [index, message] of messages.entries()) {
    // Lets a press on Cancel through.
    if (performance.now() - pausedAt > 50) {
      await new Promise((resolve) => setTimeout(resolve));
      pausedAt = performance.now();
    }
    signal.throwIfAborted();
    try {
      body.push(
        renderStatic(
          <ExportMessage
            message={stashMedia(message, stash)}
            thread={thread}
            anchor={anchorOf(index)}
            files={files}
            includeThinking={includeThinking}
          />,
          `m${index}-`,
          drawings
        )
      );
    } catch (error) {
      console.error('Failed to draw a message for the export:', error);
      plainMessages += 1;
      body.push(fallbackMarkup(message, anchorOf(index)));
    }
  }
  body.push(renderToStaticMarkup(<ExportFooter />));

  const page = new DOMParser().parseFromString(
    `<main tabindex="-1" class="outline-none mx-auto w-full max-w-[60rem] px-4 py-10 sm:px-6">${body.join('')}</main>`,
    'text/html'
  );
  await embedPictures(page, pictures, stash);
  signal.throwIfAborted();
  setDirections(page);
  keepShortBlocksWhole(page);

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
    FULL_SIZE_CSS,
    DRAWING_CSS,
    DOCUMENT_CSS,
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#f4f6fb" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#080d16" media="(prefers-color-scheme: dark)">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<meta http-equiv="x-dns-prefetch-control" content="off">
<meta name="generator" content="PolyChat">
<title>${escapeHtml(name)}</title>
<style>${css}</style>
</head>
<body class="bg-background text-foreground font-sans antialiased">
${page.body.innerHTML}
</body>
</html>
`;
  return {
    file: new Blob(stash.unpack(html), { type: 'text/html;charset=utf-8' }),
    /** How many messages have only their text, as they could not be drawn. */
    plainMessages,
  };
};

const FILE_LIMIT_MS = 30_000;

type FolderFiles = ReadonlyMap<string, Uint8Array<ArrayBuffer>>;

/** The content of each file by its name in the folder, without those too damaged to read. */
const readFolder = async (names: ReadonlyMap<Attachment, string>, signal: AbortSignal) => {
  const contents = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const [{ dataUrl }, name] of names) {
    // A file attached twice has one name, and is there once.
    if (contents.has(name)) continue;
    // Lets a press on Cancel through.
    await new Promise((resolve) => setTimeout(resolve));
    signal.throwIfAborted();
    try {
      contents.set(name, decodeDataUrl(dataUrl));
    } catch (error) {
      console.error('Failed to read an attached file for the export:', error);
    }
  }
  return contents;
};

/** The message with each file's name in the folder in place of its content. */
const putInFolder = (
  message: IMessage,
  names: ReadonlyMap<Attachment, string>,
  contents: FolderFiles
): IMessage => {
  const place = (list?: Attachment[]) =>
    list?.map((file) => {
      const name = names.get(file);
      return name ? { ...file, dataUrl: contents.has(name) ? name : '' } : file;
    });
  return {
    ...message,
    imageAttachments: place(message.imageAttachments),
    fileAttachments: place(message.fileAttachments),
  };
};

/** A picture the browser can't show is still the person's file, so it is offered as one. */
const UNKNOWN_FILE_TYPE = 'application/octet-stream' as Attachment['mediaType'];

/** What a chat has for its file, read and drawn once. Changing a choice only renders again. */
export const prepareThreadPage = async ({
  name,
  thread,
  messages,
  signal,
  onProgress,
}: {
  name: string;
  thread: Thread;
  messages: readonly IMessage[];
  signal: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}) => {
  const pictures = createPictureReader(signal);
  /** Pictures that may still say where they were taken, and whether each is offered as a file. */
  const detailed = new Map<string, boolean>();

  const readAttachment = async (file: Attachment): Promise<Attachment> => {
    const isPicture = isDrawableImage(file) || /^image\/(?!svg)/i.test(file.mediaType);
    // The example chats name files of this site, which the page can't open elsewhere.
    if (!file.dataUrl || (!isPicture && /^data:/i.test(file.dataUrl))) return file;
    if (!isPicture) {
      const response = await fetch(file.dataUrl, {
        signal: anySignal([signal, AbortSignal.timeout(FILE_LIMIT_MS)]),
      }).catch(() => undefined);
      return {
        ...file,
        dataUrl: response?.ok ? await readFileAsDataUrl(await response.blob()) : '',
      };
    }
    const picture = await pictures.read(file.dataUrl);
    if (!picture) return /^data:/i.test(file.dataUrl) ? file : { ...file, dataUrl: '' };
    if (picture.mayHaveDetails) detailed.set(file.name, !picture.size);
    return {
      ...file,
      dataUrl: picture.dataUrl,
      size: picture.bytes,
      ...(!picture.size && { mediaType: UNKNOWN_FILE_TYPE }),
    };
  };
  /** The picture's content, or its address when the page can only link to it. */
  const readMedia = async (url: string, label: string) => {
    const picture = url ? await pictures.read(url) : undefined;
    if (!picture?.size) return isWebAddress(url) ? url : '';
    if (picture.mayHaveDetails) detailed.set(label, false);
    return picture.dataUrl;
  };
  const readMessage = async (message: IMessage): Promise<IMessage> => {
    const [imageAttachments, fileAttachments] = await Promise.all(
      [message.imageAttachments, message.fileAttachments].map(
        (list) => list && Promise.all(list.map(readAttachment))
      )
    );
    const whole = { ...message, imageAttachments, fileAttachments };
    if (whole.type === 'image_url') {
      const url = await readMedia(whole.image_url.url, 'a generated picture');
      whole.image_url = { ...whole.image_url, url };
    } else if (whole.type === 'video_url') {
      const thumbnail = await readMedia(whole.video_url.thumbnail ?? '', "a video's still frame");
      whole.video_url = { ...whole.video_url, thumbnail };
    }
    return whole;
  };

  const whole = await Promise.all(messages.map(readMessage));
  signal.throwIfAborted();
  const drawings = await drawFigures(whole, { signal, onProgress });
  signal.throwIfAborted();

  const attachments = whole.flatMap(({ imageAttachments = [], fileAttachments = [] }) => [
    ...imageAttachments,
    ...fileAttachments,
  ]);
  const files = attachments.filter((file) => !isDrawableImage(file));
  const folder = nameFolderFiles(files.filter((file) => file.dataUrl));
  return {
    files: files.filter((file) => file.dataUrl).map(({ name, size }) => ({ name, size })),
    missing: getMissingFiles(whole).map(({ name }) => name),
    hasPhotos: attachments.some((file) => isDrawableImage(file) && file.dataUrl),
    detailed: [...detailed].map(([name, isFile]) => ({ name, isFile })),
    hasThinking: whole.some(getExportedThinking),
    /** Some thinking stays out whatever is chosen. */
    hidesThinking: whole.some(
      (message) => message.reasoning?.trim() && !getExportedThinking(message)
    ),
    render: async (choices: PageChoices, renderSignal: AbortSignal) => {
      const contents =
        choices.files === 'folder' ? await readFolder(folder, renderSignal) : undefined;
      const made = await renderThreadHtml({
        name,
        thread,
        messages: contents ? whole.map((message) => putInFolder(message, folder, contents)) : whole,
        drawings,
        pictures,
        signal: renderSignal,
        ...choices,
      });
      if (!contents) return { ...made, damaged: [] };
      const page = new Uint8Array(await made.file.arrayBuffer());
      renderSignal.throwIfAborted();
      return {
        ...made,
        file: createZip([
          { name: getExportFileName(name, 'html'), bytes: page },
          ...Array.from(contents, ([file, bytes]) => ({ name: `${EXPORT_FOLDER}/${file}`, bytes })),
        ]),
        /** Files that couldn't go in the folder. */
        damaged: [...folder].filter(([, file]) => !contents.has(file)).map(([file]) => file.name),
      };
    },
  };
};

export type PreparedPage = Awaited<ReturnType<typeof prepareThreadPage>>;
