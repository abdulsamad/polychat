import type { MouseEvent } from 'react';
import { useStore } from 'jotai';
import { format } from 'date-fns';
import { ExternalLinkIcon, FileTextIcon, MessageSquareIcon } from 'lucide-react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { ProjectSource } from 'utils';

import { useOpenFile } from '@/components/FileViewer';
import { showPdf } from '@/components/FileViewer/show-pdf';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { loadChatAtom, readRecords } from '@/store';
import { projectsAtom } from '@/store/projects';
import { cleanText } from '@/utils/data-check/values';
import { getMessageLink } from '@/utils/message-link';
import { rememberOpenedSource } from '@/utils/opened-sources';
import { getProjectFiles } from '@/utils/projects';
import { isPdf } from '@/utils/python/chat-files';
import { highlightHandlers, markerClassName, pillClassName } from './source-parts';
import { useIsStaticExport } from './static-export';

interface NumberedProjectSource {
  number: number;
  source: ProjectSource;
}

/** They go on from the web sources' numbers, for the pills and the markers alike. */
export const numberProjectSources = (
  sources: readonly ProjectSource[] = [],
  webSources: number
): NumberedProjectSource[] =>
  sources.map((source, index) => ({ source, number: webSources + index + 1 }));

const describe = ({ title, page, date, quote }: ProjectSource) => {
  const words = quote && cleanText(`${quote.before}${quote.match}${quote.after}`, 180);
  return {
    label: cleanText(title, 200) || 'Untitled',
    detail: page ? `page ${page}` : date ? format(date, 'MMM d, yyyy') : undefined,
    quote: words && `"${words}"`,
  };
};

/** Two passages of one file look alike, and only their words tell them apart. */
const nameSource = ({ number, source }: ProjectSourceProps) => {
  const { label, detail, quote } = describe(source);
  const kind = source.chatId ? 'chat' : 'file';
  return [
    number && `Source ${number}`,
    `${kind}: ${label}`,
    detail,
    quote,
    opensTab(source) && 'opens outside PolyChat',
  ]
    .filter(Boolean)
    .join(', ');
};

/** Only PDFs have pages, and they open in a tab of the browser's own. */
const opensTab = ({ page }: ProjectSource) => page !== undefined;

/** Opens a chat at the message, or a file at the passage. One that is gone only says so. */
const useOpenProjectSource = () => {
  const store = useStore();
  const navigate = useNavigate();
  const openFile = useOpenFile();

  const openMessage = async (
    { chatId = '', messageId = '', quote }: ProjectSource,
    button: HTMLElement
  ) => {
    const { chats } = await readRecords();
    if (!chats.some(({ id }) => id === chatId)) {
      toast.error('This chat was deleted');
      return;
    }
    const messages = await store.set(loadChatAtom, chatId);
    if (!messages.some(({ id }) => id === messageId)) {
      toast.error('This message was deleted');
      return;
    }
    const found = quote && { snippet: quote, query: quote.match };
    const { to, state } = getMessageLink(chatId, messageId, found);
    rememberOpenedSource(button);
    void navigate(to, { state });
  };

  return (source: ProjectSource, button: HTMLElement) => {
    if (source.messageId) {
      openMessage(source, button).catch((error: unknown) => {
        console.error('Failed to open a source', error);
        toast.error("Couldn't open this chat", { description: 'Try again.' });
      });
      return;
    }
    const file = store
      .get(projectsAtom)
      .flatMap(getProjectFiles)
      .find(({ fileId }) => fileId && fileId === source.fileKey);
    if (!file) toast.error('This file was removed from the project');
    // In the press itself, or the browser takes the new tab for a pop-up.
    else if (isPdf(file)) void showPdf(file, source.page);
    else openFile(file, 'text', button, source.quote);
  };
};

const usePress = (source: ProjectSource) => {
  const open = useOpenProjectSource();
  return (event: MouseEvent<HTMLButtonElement>) => open(source, event.currentTarget);
};

interface ProjectSourceProps {
  /** None when the reply doesn't cite it. */
  number?: number;
  source: ProjectSource;
}

const PillContent = ({ number, source }: ProjectSourceProps) => {
  const { label, detail } = describe(source);
  const Icon = source.fileKey ? FileTextIcon : source.messageId ? MessageSquareIcon : undefined;
  return (
    <>
      {number && (
        <span className="shrink-0 font-medium tabular-nums text-muted-foreground">{number}</span>
      )}
      {Icon && <Icon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />}
      <bdi className="min-w-0 truncate">{label}</bdi>
      {detail && <span className="shrink-0 text-muted-foreground">{detail}</span>}
    </>
  );
};

const PillButton = ({ number, source }: ProjectSourceProps) => {
  const press = usePress(source);
  const { label, quote } = describe(source);
  return (
    <button
      type="button"
      aria-label={nameSource({ number, source })}
      title={quote ? `${label}\n${quote}` : label}
      data-source-number={number}
      data-source-mark={source.mark}
      onClick={press}
      {...highlightHandlers}
      className={pillClassName}>
      <PillContent number={number} source={source} />
      {opensTab(source) && (
        <ExternalLinkIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
      )}
    </button>
  );
};

export const ProjectSourcePill = (props: ProjectSourceProps) =>
  useIsStaticExport() ? (
    <span data-source-number={props.number} className={pillClassName}>
      <PillContent {...props} />
    </span>
  ) : (
    <PillButton {...props} />
  );

const MarkerButton = ({ number, source }: NumberedProjectSource) => {
  const press = usePress(source);
  const { label, detail, quote } = describe(source);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={nameSource({ number, source })}
          data-source-number={number}
          data-source-mark={source.mark}
          onClick={press}
          {...highlightHandlers}
          className={markerClassName}>
          {number}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-xs">
        <bdi className="block truncate font-medium">{label}</bdi>
        {detail && <span className="block truncate opacity-75">{detail}</span>}
        {quote && <bdi className="line-clamp-3 opacity-75">{quote}</bdi>}
      </TooltipContent>
    </Tooltip>
  );
};

/** A numbered marker after the text that a file or chat of the project backs up. */
export const ProjectCitationMarker = ({ number, source }: NumberedProjectSource) => {
  const isStaticExport = useIsStaticExport();
  if (!isStaticExport) return <MarkerButton number={number} source={source} />;
  return (
    <span title={describe(source).label} className={markerClassName}>
      {number}
    </span>
  );
};
