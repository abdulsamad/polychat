import { useId, useState, type FocusEvent, type PointerEvent } from 'react';
import { AlertCircleIcon } from 'lucide-react';
import type { ChatSource, WebActivity, WebProblem } from 'utils';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { cn } from '@/utils';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useIsStaticExport } from './static-export';

/** How many sources show before "more", so a long search does not bury the reply. */
const VISIBLE_SOURCES = 4;
/**
 * Search queries named before "+N more". One, so a phone that cuts the line never hides a query
 * the count leaves out.
 */
const NAMED_QUERIES = 1;

// Google links its search results through a redirect, so its host says nothing about the page.
const redirectHosts = new Set(['vertexaisearch.cloud.google.com']);

const parseWebUrl = (url: string) => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : undefined;
  } catch {
    return undefined;
  }
};

/** A page's host without "www.", or the address itself when it is not a web link. */
const hostOf = (url: string) => parseWebUrl(url)?.hostname.replace(/^www\./, '') ?? url;

const describeSource = ({ url, title }: ChatSource) => {
  const parsed = parseWebUrl(url);
  if (!parsed) return undefined;
  const host = parsed.hostname.replace(/^www\./, '');
  const readableHost = redirectHosts.has(parsed.hostname) ? undefined : host;
  const label = title?.trim() || readableHost || 'Web page';
  return {
    href: parsed.href,
    label,
    host: readableHost && readableHost !== label ? readableHost : undefined,
  };
};

export type NumberedSource = NonNullable<ReturnType<typeof describeSource>> & {
  url: string;
  number: number;
};

/**
 * The sources that can be shown, numbered in order. The pills and the citation markers both number
 * from here, so a marker always matches its pill.
 */
export const describeSources = (sources: ChatSource[]): NumberedSource[] =>
  sources
    .flatMap((source) => {
      const described = describeSource(source);
      return described ? [{ ...described, url: source.url }] : [];
    })
    .map((source, index) => ({ ...source, number: index + 1 }));

/**
 * Lights up a source's pill and every marker that cites it, in the same message. A DOM attribute
 * rather than state, so hovering never re-renders the reply.
 */
const highlightSource = (element: HTMLElement, on: boolean) => {
  const number = element.dataset.sourceNumber;
  const message = element.closest('article');
  if (!number || !message) return;
  for (const match of message.querySelectorAll(`[data-source-number="${number}"]`)) {
    match.toggleAttribute('data-highlighted', on);
  }
};

/** Mouse hover and keyboard focus only: a tap would light up and fade at once. */
const highlightHandlers = {
  onPointerEnter: (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType === 'mouse') highlightSource(event.currentTarget, true);
  },
  onPointerLeave: (event: PointerEvent<HTMLElement>) => highlightSource(event.currentTarget, false),
  onFocus: (event: FocusEvent<HTMLElement>) => {
    if (event.currentTarget.matches(':focus-visible')) highlightSource(event.currentTarget, true);
  },
  onBlur: (event: FocusEvent<HTMLElement>) => highlightSource(event.currentTarget, false),
};

/** A numbered marker after the text a source backs up, opening that source like its pill. */
export const CitationMarker = (source: {
  number: number;
  href: string;
  label: string;
  host?: string;
}) => {
  const isStaticExport = useIsStaticExport();
  const marker = (
    <a
      href={source.href}
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
      aria-label={`Source ${source.number}: ${source.label}`}
      // An exported file has no script for the tooltip, so the browser's own title names it.
      title={
        isStaticExport
          ? source.host
            ? `${source.label} (${source.host})`
            : source.label
          : undefined
      }
      data-source-number={source.number}
      {...highlightHandlers}
      // The marker is small, so a coarse pointer gets a larger invisible hit area around it.
      className="relative mx-0.5 inline-flex h-[1.35em] min-w-[1.35em] -translate-y-[0.1em] items-center justify-center rounded-full border border-border/70 bg-muted px-1 align-middle text-[0.7em] leading-none font-medium tabular-nums text-muted-foreground no-underline transition-colors [-webkit-touch-callout:default] hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 data-[highlighted]:border-primary/60 data-[highlighted]:bg-primary/15 data-[highlighted]:text-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5 pointer-coarse:after:content-['']">
      {source.number}
    </a>
  );
  if (isStaticExport) return marker;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{marker}</TooltipTrigger>
      <TooltipContent side="top" className="max-w-xs">
        <span className="block truncate font-medium">{source.label}</span>
        {source.host && <span className="block truncate opacity-75">{source.host}</span>}
      </TooltipContent>
    </Tooltip>
  );
};

/** Long search queries are cut so the status stays on one line. */
const shortQuery = (query: string) => (query.length > 60 ? `${query.slice(0, 57)}...` : query);

const quoteQueries = (queries: string[]) => queries.map((query) => `"${query}"`).join(', ');

/** What the reply searched for, and the web pages it drew on, as links under it. */
export const Sources = ({
  sources,
  queries,
  service,
}: {
  sources: ChatSource[];
  queries: string[];
  /** Named when the search ran somewhere other than the model's own provider. */
  service?: 'firecrawl';
}) => {
  const searchedFor = service ? 'Searched with Firecrawl for' : 'Searched for';
  const [expanded, setExpanded] = useState(false);
  const isStaticExport = useIsStaticExport();
  const listId = useId();
  const links = describeSources(sources);
  if (!links.length && !queries.length) return null;
  // A button that would reveal a single source is not worth the click: show it instead.
  // An exported file has no script for the toggle, so it lists them all.
  const collapsible = !isStaticExport && links.length > VISIBLE_SOURCES + 1;
  const shown = collapsible && !expanded ? links.slice(0, VISIBLE_SOURCES) : links;
  // An exported file has no title tooltip on touch, so it names every query.
  const namedQueries = isStaticExport ? queries.length : NAMED_QUERIES;
  const unnamedQueries = queries.length - namedQueries;

  return (
    <section aria-label="Sources" className="w-full max-w-[48rem]">
      {links.length > 0 && (
        <p className="mb-1 text-xs font-medium text-muted-foreground">Sources ({links.length})</p>
      )}
      {queries.length > 0 && (
        // The line names the first queries, cut to fit while "+N more" stays in view; the title
        // and screen readers get every one.
        <p
          className="mb-1.5 flex min-w-0 gap-1 text-xs text-muted-foreground"
          title={quoteQueries(queries)}>
          <span aria-hidden="true" className={cn('min-w-0', !isStaticExport && 'truncate')}>
            {searchedFor}{' '}
            {quoteQueries(
              isStaticExport ? queries : queries.slice(0, namedQueries).map(shortQuery)
            )}
          </span>
          {unnamedQueries > 0 && (
            <span aria-hidden="true" className="shrink-0">
              +{unnamedQueries} more
            </span>
          )}
          <span className="sr-only">
            {searchedFor} {quoteQueries(queries)}
          </span>
        </p>
      )}
      {links.length > 0 && (
        <ul id={listId} className="flex flex-wrap gap-1.5">
          {shown.map(({ href, label, host, number }) => (
            <li key={href} className="min-w-0 max-w-full">
              <a
                href={href}
                data-source-number={number}
                {...highlightHandlers}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                title={href}
                // Long press shows the link's own preview and menu on iOS, which links elsewhere skip.
                className="flex min-h-7 pointer-coarse:min-h-9 [-webkit-touch-callout:default] max-w-[20rem] items-center gap-1.5 rounded-full border border-border/70 bg-background/70 px-2.5 py-1 text-xs text-foreground/85 shadow-sm transition-colors hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 data-[highlighted]:border-primary/60 data-[highlighted]:bg-primary/10">
                {/* The number the reply's citation markers use. */}
                <span className="shrink-0 font-medium tabular-nums text-muted-foreground">
                  {number}
                </span>
                <span className="min-w-0 truncate">{label}</span>
                {host && (
                  <span className="max-w-[8rem] shrink-0 truncate text-muted-foreground">
                    {host}
                  </span>
                )}
              </a>
            </li>
          ))}
          {collapsible && (
            <li>
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={listId}
                onClick={() => setExpanded((value) => !value)}
                className="flex min-h-7 pointer-coarse:min-h-9 items-center rounded-full px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent/45 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
                {expanded ? 'Show fewer' : `${links.length - VISIBLE_SOURCES} more`}
              </button>
            </li>
          )}
        </ul>
      )}
    </section>
  );
};

const noticeClassName =
  'w-full max-w-[40rem] border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground [&>svg]:left-3 [&>svg]:top-2.5 [&>svg]:size-3.5 [&>svg~*]:pl-5';

const describeActivity = (activity: WebActivity, detail?: string) => {
  if (activity === 'search') {
    return detail ? `Searching the web for "${shortQuery(detail)}"` : 'Searching the web';
  }
  return detail ? `Reading ${hostOf(detail)}` : 'Reading the linked page';
};

/** What the reply is doing on the web, while it streams. */
export const WebActivityStatus = ({
  activity,
  detail,
}: {
  activity: WebActivity;
  detail?: string;
}) => (
  <p role="status" className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
    <Spinner aria-hidden="true" className="size-3.5 shrink-0" />
    <span className="truncate">{describeActivity(activity, detail)}</span>
  </p>
);

const problemText: Record<WebProblem, string> = {
  'no-credits': "Firecrawl is out of credits. This reply didn't finish searching the web.",
  'key-rejected':
    "Firecrawl didn't accept your key. Check it in Settings. This reply may be missing web results.",
  'rate-limited':
    'Firecrawl is limiting requests. Wait a minute before searching again. This reply may be missing web results.',
  unreachable: "Couldn't reach Firecrawl. This reply may be missing web results.",
  locked: "Your Firecrawl key was locked, so this reply didn't search the web.",
  'no-tools': "This model can't use Firecrawl, so this reply didn't search the web.",
};

/** The search service failed, so the reply may not have what the web would have added. */
export const WebProblemNotice = ({ problem }: { problem: WebProblem }) => (
  <Alert className={noticeClassName}>
    <AlertCircleIcon aria-hidden="true" />
    <AlertDescription>{problemText[problem]}</AlertDescription>
  </Alert>
);

/** Linked pages the provider could not open, so the reply cannot be taken as based on them. */
export const UnreadLinks = ({ urls }: { urls: string[] }) => {
  const hosts = [...new Set(urls.map(hostOf))];
  const named = hosts.length === 1 ? hosts[0] : `${hosts.length} linked pages`;
  return (
    <Alert className={noticeClassName}>
      <AlertCircleIcon aria-hidden="true" />
      <AlertDescription>
        {`Couldn't open ${named}. This reply isn't based on ${hosts.length === 1 ? 'that page' : 'them'}.`}
      </AlertDescription>
    </Alert>
  );
};
