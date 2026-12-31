import { useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useAtomValue, useSetAtom } from 'jotai';
import {
  AlertCircleIcon,
  ChevronDownIcon,
  FolderSearchIcon,
  GlobeIcon,
  SearchIcon,
} from 'lucide-react';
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
import { keepOpeningInView } from '@/utils/opening-view';
import { describeSourcesBox } from '@/utils/sources-title';
import { FIRECRAWL_BILLING_URL } from '@/utils/firecrawl-account';
import { toWebSearchChange } from '@/utils/model-capabilities';
import { threadAtom, threadBusyElsewhereAtom, updateThreadSettingsAtom } from '@/store';
import useOpenByokSettings from '@/hooks/useOpenByokSettings';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { nameProjectSource, numberProjectSources, ProjectSourceRow } from './ProjectSources';
import { Fold } from './ReplySteps';
import {
  highlightHandlers,
  markerClassName,
  rowClassName,
  rowMarkClassName,
  rowNameClassName,
} from './source-parts';
import { FIRST_STATUS } from './ReplyStatus';
import { useIsStaticExport } from './static-export';

/** How many rows an opened list starts with, so a long search doesn't bury what comes after it. */
const FIRST_SOURCES = 8;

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
 * The sources that can be shown, numbered in order. The rows and the citation markers both number
 * from here, so a marker always matches its row.
 */
export const describeSources = (sources: ChatSource[]): NumberedSource[] =>
  sources
    .flatMap((source) => {
      const described = describeSource(source);
      return described ? [{ ...described, url: source.url }] : [];
    })
    .map((source, index) => ({ ...source, number: index + 1 }));

/** A numbered marker after the text a source backs up, opening that source like its row. */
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

/** Every query, whole: the box they are in is only open for someone who asked. */
const SearchedFor = ({ label, queries }: { label: string; queries: string[] }) => (
  <p className="flex gap-2 px-2.5 py-2 text-xs leading-5 text-muted-foreground">
    <span className={cn(rowMarkClassName, 'h-5 items-center')}>
      <SearchIcon className="size-3.5" aria-hidden="true" />
    </span>
    <span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">
      {label} {quoteQueries(queries)}
    </span>
  </p>
);

const WebSourceRow = ({ href, label, host, number }: NumberedSource) => (
  <a
    href={href}
    data-source-number={number}
    {...highlightHandlers}
    target="_blank"
    rel="noopener noreferrer"
    referrerPolicy="no-referrer"
    title={`${label}\n${href}`}
    className={rowClassName}>
    {/* The number the reply's citation markers use. */}
    <span className={rowMarkClassName}>{number}</span>
    <bdi className={rowNameClassName}>{label}</bdi>
    {host && <span className="max-w-[40%] shrink-0 truncate text-muted-foreground">{host}</span>}
  </a>
);

const rowsClassName = 'divide-y divide-border/60';

const SourceRows = ({ rows }: { rows: ReactNode[] }) => {
  const [isWhole, setIsWhole] = useState(false);
  const restRef = useRef<HTMLUListElement>(null);
  const isKeyPress = useRef(false);
  const isStaticExport = useIsStaticExport();
  const toItems = (shown: ReactNode[]) => shown.map((row, index) => <li key={index}>{row}</li>);
  // A button for one or two rows is not worth the press, and an exported file has no script for it.
  if (isStaticExport || rows.length <= FIRST_SOURCES + 2) {
    return <ul className={rowsClassName}>{toItems(rows)}</ul>;
  }
  return (
    <Collapsible
      open={isWhole}
      onOpenChange={(opens) => {
        flushSync(() => setIsWhole(opens));
        // The button moves below the new rows, and a keyboard reader goes on with those.
        if (opens && isKeyPress.current) {
          restRef.current?.querySelector<HTMLElement>('a, button')?.focus({ preventScroll: true });
        }
      }}
      className={rowsClassName}>
      <ul className={rowsClassName}>{toItems(rows.slice(0, FIRST_SOURCES))}</ul>
      <CollapsibleContent>
        <ul ref={restRef} className={rowsClassName}>
          {toItems(rows.slice(FIRST_SOURCES))}
        </ul>
      </CollapsibleContent>
      <CollapsibleTrigger
        onClickCapture={({ detail }) => {
          isKeyPress.current = detail === 0;
        }}
        className={cn(rowClassName, 'text-muted-foreground')}>
        <span className={rowMarkClassName}>
          <ChevronDownIcon
            className={cn(
              'size-3.5 transition-transform duration-150 motion-reduce:transition-none',
              isWhole && 'rotate-180'
            )}
            aria-hidden="true"
          />
        </span>
        {isWhole ? 'Show fewer' : `Show all ${rows.length}`}
      </CollapsibleTrigger>
    </Collapsible>
  );
};

/** What the reply searched for, and the web pages and parts of its project it drew on. */
export const Sources = ({
  sources = [],
  queries = [],
  firecrawlQueries = [],
  service,
  projectSearch,
  isNew = false,
}: {
  sources?: ChatSource[];
  queries?: string[];
  /** Those Firecrawl ran beside the provider's. */
  firecrawlQueries?: string[];
  /** Named when the search ran somewhere other than the model's own provider. */
  service?: 'firecrawl';
  projectSearch?: ReplyProjectSearch;
  /** The reply was written while the chat was open, so they fade in under it. */
  isNew?: boolean;
}) => {
  const isStaticExport = useIsStaticExport();
  const boxRef = useRef<HTMLElement>(null);
  const links = describeSources(sources);
  const projectQueries = projectSearch?.queries ?? [];
  const found = projectSearch?.sources ?? [];
  const isCited = Boolean(projectSearch?.citations?.length);
  const cited = isCited ? found : [];
  const uncited = isCited ? [] : found;
  const count = links.length + cited.length;
  const allQueries = [...queries, ...firecrawlQueries, ...projectQueries];
  if (!count && !uncited.length && !allQueries.length) return null;

  const rows = [
    ...links.map((link) => <WebSourceRow {...link} />),
    ...numberProjectSources(cited, links.length).map((source) => <ProjectSourceRow {...source} />),
  ];
  const isOnWeb = links.length > 0 || queries.length > 0 || firecrawlQueries.length > 0;
  const Icon = isOnWeb ? GlobeIcon : FolderSearchIcon;
  const { title, names } = describeSourcesBox({
    cited: [...links.map(({ host, label }) => host ?? label), ...cited.map(nameProjectSource)],
    uncited: uncited.map(nameProjectSource),
    webQueries: [...queries, ...firecrawlQueries],
    projectQueries,
    problem: projectSearch?.problem,
  });

  return (
    <section
      ref={boxRef}
      aria-label="Sources"
      className={cn('mt-1.5 w-full max-w-[48rem] min-w-0', isNew && 'step-entry')}>
      <Fold
        // Open in a file, so that a printed one has them.
        onOpenChange={(opens) => {
          if (opens && boxRef.current) keepOpeningInView(boxRef.current);
        }}
        defaultOpen={isStaticExport}
        className="overflow-clip rounded-lg border border-border/70 bg-muted/20"
        triggerClassName="min-h-8 bg-muted/20 px-2.5 py-1.5"
        contentClassName={cn('border-t border-border/70', rowsClassName)}
        heading={
          <>
            <Icon className="size-3.5 shrink-0 text-primary/75" aria-hidden="true" />
            <span data-sources-toggle className="shrink-0 font-medium text-foreground/75">
              {title}
            </span>
            {/* Inside is all of it again. It keeps its place, so nothing moves. */}
            <bdi className="min-w-0 flex-1 truncate transition-opacity duration-150 group-data-[state=open]/fold:opacity-0 motion-reduce:transition-none [[open]>summary_&]:opacity-0">
              {names.join(', ')}
            </bdi>
          </>
        }>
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
        {rows.length > 0 && <SourceRows rows={rows} />}
        {uncited.length > 0 && (
          <div className={rowsClassName}>
            {count > 0 && (
              <p className="px-2.5 py-2 text-xs text-muted-foreground">
                Found in this project, not cited
              </p>
            )}
            <SourceRows
              rows={uncited.map((source) => (
                <ProjectSourceRow source={source} />
              ))}
            />
          </div>
        )}
      </Fold>
    </section>
  );
};

const noticeClassName =
  'w-full max-w-[40rem] border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground [&>svg]:left-3 [&>svg]:top-2.5 [&>svg]:size-3.5 [&>svg~*]:pl-5';

const describeActivity = (activity: WebActivity | 'results', detail?: string, sourceCount = 0) => {
  if (activity === 'results') {
    if (!sourceCount) return 'Thinking';
    return `Going through ${sourceCount} ${sourceCount === 1 ? 'source' : 'sources'}`;
  }
  if (activity === 'thinking') return 'Thinking';
  if (activity === 'search') {
    return detail ? `Searching the web for "${shortQuery(detail)}"` : 'Searching the web';
  }
  if (activity === 'images') {
    return detail ? `Finding images of "${shortQuery(detail)}"` : 'Finding images';
  }
  return detail ? `Reading ${hostOf(detail)}` : 'Reading the linked page';
};

const ActivityStatus = ({ children, announced }: { children: string; announced?: string }) => (
  <p
    className={cn(
      'flex min-w-0 max-w-full items-center gap-2 text-xs text-muted-foreground',
      FIRST_STATUS
    )}>
    <Spinner aria-hidden="true" className="size-3.5 shrink-0" />
    {/* A count that goes up would be read out, and settle in, each time. */}
    <span
      key={announced ?? children}
      aria-hidden="true"
      className="step-entry min-w-0 truncate tabular-nums">
      {children}
    </span>
    <span role="status" className="sr-only">
      {announced ?? children}
    </span>
  </p>
);

/** What the reply is doing on the web, while it streams. */
export const WebActivityStatus = ({
  activity,
  detail,
  sourceCount,
}: {
  activity: WebActivity | 'results';
  detail?: string;
  /** Found so far. They are listed once the reply is done. */
  sourceCount?: number;
}) => (
  <ActivityStatus
    announced={activity === 'results' && sourceCount ? 'Going through the sources' : undefined}>
    {describeActivity(activity, detail, sourceCount)}
  </ActivityStatus>
);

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
