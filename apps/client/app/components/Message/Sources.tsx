import { useId, useState } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import { AlertCircleIcon } from 'lucide-react';
import type {
  ChatSource,
  ProjectActivity,
  ProjectSearchProblem,
  ReplyProjectSearch,
  WebActivity,
  WebProblem,
} from 'utils';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { PICTURES_LEFT_OUT_TEXT } from '@/utils/document-pictures/describe';
import { cn } from '@/utils';
import { FIRECRAWL_BILLING_URL } from '@/utils/firecrawl';
import { toWebSearchChange } from '@/utils/model-capabilities';
import { threadAtom, threadBusyElsewhereAtom, updateThreadSettingsAtom } from '@/store';
import useOpenByokSettings from '@/hooks/useOpenByokSettings';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { numberProjectSources, ProjectSourcePill } from './ProjectSources';
import { Fold } from './ReplySteps';
import { highlightHandlers, markerClassName, pillClassName } from './source-parts';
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
export const hostOf = (url: string) => parseWebUrl(url)?.hostname.replace(/^www\./, '') ?? url;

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
      className={markerClassName}>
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

/**
 * The line names the first queries, cut to fit while "+N more" stays in view; the title and screen
 * readers get every one.
 */
const SearchedFor = ({ label, queries }: { label: string; queries: string[] }) => {
  const isStaticExport = useIsStaticExport();
  // An exported file has no title tooltip on touch, so it names every query.
  const namedQueries = isStaticExport ? queries.length : NAMED_QUERIES;
  const unnamedQueries = queries.length - namedQueries;
  return (
    <p
      className="mb-1.5 flex min-w-0 gap-1 text-xs text-muted-foreground"
      title={quoteQueries(queries)}>
      <span aria-hidden="true" className={cn('min-w-0', !isStaticExport && 'truncate')}>
        {label}{' '}
        {quoteQueries(isStaticExport ? queries : queries.slice(0, namedQueries).map(shortQuery))}
      </span>
      {unnamedQueries > 0 && (
        <span aria-hidden="true" className="shrink-0">
          +{unnamedQueries} more
        </span>
      )}
      <span className="sr-only">
        {label} {quoteQueries(queries)}
      </span>
    </p>
  );
};

/** What the reply searched for, and the web pages and parts of its project it drew on. */
export const Sources = ({
  sources = [],
  queries = [],
  firecrawlQueries = [],
  service,
  projectSearch,
  isSearchingProject = false,
}: {
  sources?: ChatSource[];
  queries?: string[];
  /** Those Firecrawl ran beside the provider's. */
  firecrawlQueries?: string[];
  /** Named when the search ran somewhere other than the model's own provider. */
  service?: 'firecrawl';
  projectSearch?: ReplyProjectSearch;
  /** Its status says what for. */
  isSearchingProject?: boolean;
}) => {
  const [expanded, setExpanded] = useState(false);
  const isStaticExport = useIsStaticExport();
  const listId = useId();
  const links = describeSources(sources);
  const projectQueries = isSearchingProject ? [] : (projectSearch?.queries ?? []);
  const found = projectSearch?.sources ?? [];
  const isCited = Boolean(projectSearch?.citations?.length);
  const pills = [
    ...links.map(({ href, label, host, number }) => (
      <a
        href={href}
        data-source-number={number}
        {...highlightHandlers}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
        title={href}
        className={pillClassName}>
        {/* The number the reply's citation markers use. */}
        <span className="shrink-0 font-medium tabular-nums text-muted-foreground">{number}</span>
        <span className="min-w-0 truncate">{label}</span>
        {host && (
          <span className="max-w-[8rem] shrink-0 truncate text-muted-foreground">{host}</span>
        )}
      </a>
    )),
    ...numberProjectSources(isCited ? found : [], links.length).map((source) => (
      <ProjectSourcePill {...source} />
    )),
  ];
  const uncited = isCited ? [] : found;
  if (
    !pills.length &&
    !queries.length &&
    !firecrawlQueries.length &&
    !projectQueries.length &&
    !uncited.length
  )
    return null;
  // A button that would reveal a single source is not worth the click: show it instead.
  // An exported file has no script for the toggle, so it lists them all.
  const collapsible = !isStaticExport && pills.length > VISIBLE_SOURCES + 1;
  const shown = collapsible && !expanded ? pills.slice(0, VISIBLE_SOURCES) : pills;

  return (
    <section aria-label="Sources" className="w-full max-w-[48rem]">
      {pills.length > 0 && (
        <p className="mb-1 text-xs font-medium text-muted-foreground">Sources ({pills.length})</p>
      )}
      {queries.length > 0 && (
        <SearchedFor
          label={service ? 'Searched with Firecrawl for' : 'Searched for'}
          queries={queries}
        />
      )}
      {firecrawlQueries.length > 0 && (
        <SearchedFor label="Searched with Firecrawl for" queries={firecrawlQueries} />
      )}
      {projectQueries.length > 0 && (
        <SearchedFor
          label={
            projectSearch?.problem === 'failed' && !found.length
              ? 'Tried to search this project for'
              : 'Searched this project for'
          }
          queries={projectQueries}
        />
      )}
      {pills.length > 0 && (
        <ul id={listId} className="flex flex-wrap gap-1.5">
          {shown.map((pill, index) => (
            <li key={index} className="min-w-0 max-w-full">
              {pill}
            </li>
          ))}
          {collapsible && (
            <li>
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={listId}
                onClick={() => setExpanded((value) => !value)}
                data-sources-toggle
                className="flex min-h-7 pointer-coarse:min-h-11 items-center rounded-full px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent/45 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
                {expanded ? 'Show fewer' : `${pills.length - VISIBLE_SOURCES} more`}
              </button>
            </li>
          )}
        </ul>
      )}
      {uncited.length > 0 && (
        <Fold
          className="mt-1.5"
          triggerClassName="-ml-1 w-fit rounded-md px-1 py-1"
          contentClassName="pt-1.5"
          heading={
            <span data-sources-toggle>Found in this project, not cited ({uncited.length})</span>
          }>
          <ul className="flex flex-wrap gap-1.5">
            {uncited.map((source) => (
              <li key={source.mark} className="min-w-0 max-w-full">
                <ProjectSourcePill source={source} />
              </li>
            ))}
          </ul>
        </Fold>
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
  if (activity === 'images') {
    return detail ? `Finding images of "${shortQuery(detail)}"` : 'Finding images';
  }
  return detail ? `Reading ${hostOf(detail)}` : 'Reading the linked page';
};

const ActivityStatus = ({ children }: { children: string }) => (
  <p role="status" className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
    <Spinner aria-hidden="true" className="size-3.5 shrink-0" />
    <span className="truncate">{children}</span>
  </p>
);

/** What the reply is doing on the web, while it streams. */
export const WebActivityStatus = ({
  activity,
  detail,
}: {
  activity: WebActivity;
  detail?: string;
}) => <ActivityStatus>{describeActivity(activity, detail)}</ActivityStatus>;

export const ProjectSearchStatus = ({ activity }: { activity: ProjectActivity }) => (
  <ActivityStatus>
    {activity.kind === 'search'
      ? `Searching this project for "${shortQuery(activity.query)}"`
      : 'Reading more of this project'}
  </ActivityStatus>
);

export const ProjectSearchNotice = ({ problem }: { problem: ProjectSearchProblem }) =>
  problem === 'partial' ? (
    <p className="text-xs text-muted-foreground">
      Some files or chats couldn&apos;t be searched in full.
    </p>
  ) : (
    <Alert className={noticeClassName}>
      <AlertCircleIcon aria-hidden="true" />
      <AlertDescription>
        Searching this project didn&apos;t work, so this reply may be missing what is in it.
      </AlertDescription>
    </Alert>
  );

const problemText: Record<WebProblem, string> = {
  'no-credits': 'Firecrawl is out of credits. This reply may be missing web results or pictures.',
  'key-rejected':
    "Firecrawl didn't accept your key. This reply may be missing web results or pictures.",
  'rate-limited':
    'Firecrawl is limiting requests. Wait a minute before searching again. This reply may be missing web results or pictures.',
  unreachable: "Couldn't reach Firecrawl. This reply may be missing web results or pictures.",
  locked: "Your Firecrawl key was locked, so this reply didn't search the web.",
  'no-key': "Firecrawl needs your key, so this reply didn't search the web.",
  'no-tools': "This model can't use Firecrawl, so this reply didn't search the web.",
  refused: "This reply didn't search the web. The provider didn't allow it with this key or model.",
};

const noticeActionClassName = 'h-auto p-0 text-xs pointer-coarse:min-h-11';

/** Where a problem the person can fix is fixed. */
const WebProblemAction = ({ problem }: { problem: WebProblem }) => {
  const openToolSettings = useOpenByokSettings('tools');

  if (problem === 'no-credits') {
    return (
      <Button asChild variant="link" className={noticeActionClassName}>
        <a href={FIRECRAWL_BILLING_URL} target="_blank" rel="noopener noreferrer">
          Add credits
        </a>
      </Button>
    );
  }
  if (problem === 'key-rejected' || problem === 'no-key') {
    return (
      <Button
        type="button"
        variant="link"
        className={noticeActionClassName}
        onClick={openToolSettings}>
        {problem === 'no-key' ? 'Add a Firecrawl key' : 'Open Tools settings'}
      </Button>
    );
  }
  return null;
};

/** Turns search off where the provider refuses it, for this chat or for new ones. */
const RefusedSearchActions = () => {
  const thread = useAtomValue(threadAtom);
  const isBusyElsewhere = useAtomValue(threadBusyElsewhereAtom);
  const updateThreadSettings = useSetAtom(updateThreadSettingsAtom);
  const openDefaults = useOpenByokSettings('defaults');

  if (!thread || isBusyElsewhere || thread.settings.modelConfig.webSearch === false) return null;
  return (
    <>
      <Button
        type="button"
        variant="link"
        className={noticeActionClassName}
        onClick={() =>
          updateThreadSettings({
            modelConfig: {
              ...thread.settings.modelConfig,
              ...toWebSearchChange(false, thread.settings.profile, undefined),
            },
          })
        }>
        Turn off for this chat
      </Button>
      <Button type="button" variant="link" className={noticeActionClassName} onClick={openDefaults}>
        Change for new chats
      </Button>
    </>
  );
};

/** The search service failed, so the reply may not have what the web would have added. */
export const WebProblemNotice = ({
  problem,
  isLatest = false,
}: {
  problem: WebProblem;
  isLatest?: boolean;
}) => {
  // An exported file can't fix anything, so it only says what happened.
  const isStaticExport = useIsStaticExport();
  // It can be true of every reply in a chat, so only the newest one explains it.
  if (problem === 'refused' && !isLatest) {
    return <p className="text-xs text-muted-foreground">Didn&apos;t search the web.</p>;
  }
  return (
    <Alert className={noticeClassName}>
      <AlertCircleIcon aria-hidden="true" />
      <AlertDescription className="flex flex-wrap items-center gap-x-2">
        <span>{problemText[problem]}</span>
        {isStaticExport ? null : problem === 'refused' ? (
          <RefusedSearchActions />
        ) : (
          <WebProblemAction problem={problem} />
        )}
      </AlertDescription>
    </Alert>
  );
};

export const PicturesLeftOutNotice = () => (
  <Alert className={noticeClassName}>
    <AlertCircleIcon aria-hidden="true" />
    <AlertDescription>{PICTURES_LEFT_OUT_TEXT}</AlertDescription>
  </Alert>
);

/** One page's address however it is written, to match a failed read with a search result. */
const pageKey = (url: string) => {
  const parsed = parseWebUrl(url);
  if (!parsed) return url;
  parsed.hash = '';
  return parsed.href;
};

/**
 * Pages that could not be opened. The reply cannot be taken as based on them, beyond the
 * description a search gave of the ones it found, which are among the reply's sources.
 */
export const UnreadLinks = ({ urls, sources }: { urls: string[]; sources?: ChatSource[] }) => {
  const found = new Set(sources?.map(({ url }) => pageKey(url)));
  const describe = (group: string[], one: string, many: string) => {
    const pages = [...new Set(group.map(pageKey))];
    if (!pages.length) return undefined;
    return pages.length === 1
      ? `Couldn't open ${hostOf(pages[0])}. ${one}`
      : `Couldn't open ${pages.length} pages. ${many}`;
  };
  const notes = [
    describe(
      urls.filter((url) => !found.has(pageKey(url))),
      "This reply isn't based on that page.",
      "This reply isn't based on them."
    ),
    describe(
      urls.filter((url) => found.has(pageKey(url))),
      'This reply uses only its search description.',
      'This reply uses only their search descriptions.'
    ),
  ].filter(Boolean);
  return (
    <Alert className={noticeClassName}>
      <AlertCircleIcon aria-hidden="true" />
      <AlertDescription>{notes.join(' ')}</AlertDescription>
    </Alert>
  );
};
