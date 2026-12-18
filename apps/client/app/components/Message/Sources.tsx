import { useId, useState } from 'react';
import { AlertCircleIcon } from 'lucide-react';
import type { ChatSource, WebActivity } from 'utils';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Spinner } from '@/components/ui/spinner';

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

/** Long search queries are cut so the status stays on one line. */
const shortQuery = (query: string) => (query.length > 60 ? `${query.slice(0, 57)}...` : query);

const quoteQueries = (queries: string[]) => queries.map((query) => `"${query}"`).join(', ');

/** What the reply searched for, and the web pages it drew on, as links under it. */
export const Sources = ({ sources, queries }: { sources: ChatSource[]; queries: string[] }) => {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const links = sources.map(describeSource).filter((source) => source !== undefined);
  if (!links.length && !queries.length) return null;
  // A button that would reveal a single source is not worth the click: show it instead.
  const collapsible = links.length > VISIBLE_SOURCES + 1;
  const shown = collapsible && !expanded ? links.slice(0, VISIBLE_SOURCES) : links;
  const unnamedQueries = queries.length - NAMED_QUERIES;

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
          <span aria-hidden="true" className="min-w-0 truncate">
            Searched for {quoteQueries(queries.slice(0, NAMED_QUERIES).map(shortQuery))}
          </span>
          {unnamedQueries > 0 && (
            <span aria-hidden="true" className="shrink-0">
              +{unnamedQueries} more
            </span>
          )}
          <span className="sr-only">Searched for {quoteQueries(queries)}</span>
        </p>
      )}
      {links.length > 0 && (
        <ul id={listId} className="flex flex-wrap gap-1.5">
          {shown.map(({ href, label, host }, index) => (
            <li key={href} className="min-w-0 max-w-full">
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                title={href}
                // Long press shows the link's own preview and menu on iOS, which links elsewhere skip.
                className="flex min-h-7 pointer-coarse:min-h-9 [-webkit-touch-callout:default] max-w-[20rem] items-center gap-1.5 rounded-full border border-border/70 bg-background/70 px-2.5 py-1 text-xs text-foreground/85 shadow-sm transition-colors hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
                {/* A number to refer to ("source 2"), which a citation can point at later. */}
                <span className="shrink-0 font-medium tabular-nums text-muted-foreground">
                  {index + 1}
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

/** Linked pages the provider could not open, so the reply cannot be taken as based on them. */
export const UnreadLinks = ({ urls }: { urls: string[] }) => {
  const hosts = [...new Set(urls.map(hostOf))];
  const named = hosts.length === 1 ? hosts[0] : `${hosts.length} linked pages`;
  return (
    <Alert className="w-full max-w-[40rem] border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground [&>svg]:left-3 [&>svg]:top-2.5 [&>svg]:size-3.5 [&>svg~*]:pl-5">
      <AlertCircleIcon aria-hidden="true" />
      <AlertDescription>
        {`Couldn't open ${named}. This reply isn't based on ${hosts.length === 1 ? 'that page' : 'them'}.`}
      </AlertDescription>
    </Alert>
  );
};
