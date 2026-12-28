import { useId, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import type { FoundImage } from 'utils';

import { Button } from '@/components/ui/button';
import { cn } from '@/utils';
import { foundImageId, resolutionOf } from '@/utils/chat-images';
import { useOpenChatImage } from '@/components/Thread/ChatImageViewer';
import { VIEWER_IMAGE_ATTRIBUTE } from '@/components/Message/ImageEditorDialog';
import { hostOf } from './Sources';
import { useIsStaticExport } from './static-export';

/** Addresses that did not load since the page opened, so the viewer skips them like the grid. */
export const unavailableImages = new Set<string>();

type NumberedImage = FoundImage & { index: number };

const PageLink = ({ image, resolution }: { image: FoundImage; resolution?: string }) => (
  <a
    href={image.pageUrl}
    target="_blank"
    rel="noopener noreferrer"
    referrerPolicy="no-referrer"
    title={image.title}
    className="flex min-w-0 flex-col justify-center rounded-md px-1 py-1 text-xs leading-4 hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-11">
    {image.title ? <span className="truncate">{image.title}</span> : null}
    <span className="flex justify-between gap-2 text-muted-foreground">
      <span className="truncate">{hostOf(image.pageUrl)}</span>
      {/* The site matters more, so a narrow tile keeps all its room for that. */}
      {resolution && (
        <span className="hidden shrink-0 tabular-nums @[10rem]:block">{resolution}</span>
      )}
    </span>
  </a>
);

/** Shown at first when one search found pictures, and for each search when several did. */
const VISIBLE_IMAGES = 8;
const VISIBLE_IMAGES_PER_SEARCH = 4;

const ImageTile = ({
  image,
  id,
  eager,
  onFail,
}: {
  image: NumberedImage;
  id: string;
  eager: boolean;
  onFail: (url: string) => void;
}) => {
  const openChatImage = useOpenChatImage();
  const imageRef = useRef<HTMLImageElement>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [resolution, setResolution] = useState<string>();

  const showLoaded = ({ naturalWidth, naturalHeight }: HTMLImageElement) => {
    setIsLoaded(true);
    setResolution(resolutionOf(image.url, naturalWidth, naturalHeight));
  };

  // A cached picture can be there before React listens for it, and should not fade in again.
  useLayoutEffect(() => {
    if (imageRef.current?.complete && imageRef.current.naturalWidth) showLoaded(imageRef.current);
  }, []);

  return (
    <li className="@container min-w-0">
      <button
        type="button"
        aria-label={`Open image: ${image.title || hostOf(image.pageUrl)}`}
        onClick={() => openChatImage?.(id)}
        {...{ [VIEWER_IMAGE_ATTRIBUTE]: id }}
        className={cn(
          'block aspect-[4/3] w-full cursor-zoom-in overflow-hidden rounded-lg border border-border/70 bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          !isLoaded && 'motion-safe:animate-pulse'
        )}>
        <img
          ref={imageRef}
          src={image.url}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={({ currentTarget }) => {
            unavailableImages.delete(image.url);
            showLoaded(currentTarget);
          }}
          onError={() => onFail(image.url)}
          className={cn(
            // White in both themes: dark logos and diagrams often have a clear background.
            // Cropped from nearer the top, where faces are.
            'size-full bg-white object-cover object-[50%_25%] transition-opacity duration-200 motion-reduce:transition-none',
            !isLoaded && 'opacity-0'
          )}
        />
      </button>
      <PageLink image={image} resolution={resolution} />
    </li>
  );
};

const PageLinks = ({ images }: { images: NumberedImage[] }) => (
  <ul className="grid gap-x-3 sm:grid-cols-2">
    {images.map((image) => (
      <li key={image.url} className="min-w-0">
        <PageLink image={image} />
      </li>
    ))}
  </ul>
);

/** The pictures of one search. */
const ImageGroup = ({
  messageId,
  images,
  heading,
  limit,
  eager,
}: {
  messageId: string;
  images: NumberedImage[];
  heading?: string;
  limit: number;
  eager: boolean;
}) => {
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [expanded, setExpanded] = useState(false);
  // How many to keep for the one last focused: a second search lowers the limit mid-reply, which
  // would otherwise take that picture, and the reader's place, away.
  const [held, setHeld] = useState(0);
  const contentRef = useRef<HTMLDivElement>(null);
  const contentId = useId();

  const working = images.filter(({ url }) => !failed.has(url));
  const listed = working.length ? working : images;
  // A button that would reveal a single picture is not worth the press: show it instead.
  const visible = Math.max(limit, held);
  const collapsible = listed.length > (expanded ? limit : visible) + 1;
  // One that doesn't load is replaced by the next spare, so the grid mostly keeps its height.
  const shown = collapsible && !expanded ? listed.slice(0, visible) : listed;

  const replaceFailed = (url: string) => {
    unavailableImages.add(url);
    const items = () => contentRef.current?.querySelectorAll('li') ?? [];
    const place = shown.findIndex((image) => image.url === url);
    const hadFocus = items()[place]?.contains(document.activeElement);
    flushSync(() => setFailed((urls) => new Set(urls).add(url)));
    if (!hadFocus) return;
    // Focus goes to what took its place, not back to the top of the page.
    const next = items()[Math.min(place, items().length - 1)];
    next?.querySelector<HTMLElement>('button, a')?.focus({ preventScroll: true });
  };

  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    const button = event.currentTarget;
    flushSync(() => {
      setExpanded(!expanded);
      setHeld(0);
    });
    if (expanded) button.scrollIntoView({ block: 'nearest' });
    else {
      contentRef.current
        ?.querySelectorAll('li')
        [visible]?.querySelector<HTMLElement>('button, a')
        ?.focus();
    }
  };

  return (
    <figure className="min-w-0">
      {heading && (
        <figcaption className="mb-1.5 line-clamp-2 text-xs font-medium break-words text-muted-foreground">
          {heading}
        </figcaption>
      )}
      <div
        id={contentId}
        ref={contentRef}
        onFocus={({ target }) => {
          const items = [...(contentRef.current?.querySelectorAll('li') ?? [])];
          setHeld(items.findIndex((item) => item.contains(target)) + 1);
        }}>
        {working.length ? (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {shown.map((image) => (
              <ImageTile
                key={image.url}
                image={image}
                id={foundImageId(messageId, image.index)}
                eager={eager}
                onFail={replaceFailed}
              />
            ))}
          </ul>
        ) : (
          <>
            <p className="mb-1 text-xs font-medium text-muted-foreground">
              These images couldn&apos;t be shown here. See them on their pages:
            </p>
            <PageLinks images={shown} />
          </>
        )}
      </div>
      {collapsible && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={expanded}
          aria-controls={contentId}
          onClick={toggle}
          className="mt-1 h-7 px-2 text-xs text-muted-foreground pointer-coarse:min-h-11">
          {expanded
            ? 'Show fewer'
            : `Show all ${listed.length} ${working.length ? 'images' : 'links'}`}
        </Button>
      )}
    </figure>
  );
};

/**
 * Pictures an image search found. They load without asking, unlike an image the model links to
 * (MessageImage): their addresses come from the search service, so they can't carry chat text.
 * Each stays on its own site, so the link to its page always shows. One that doesn't load gives
 * its place to the next, and a search with none left lists its pages. An exported file must not
 * contact those sites, so it only lists the pages.
 */
const FoundImages = ({
  messageId,
  images,
  eager = false,
}: {
  messageId: string;
  images: FoundImage[];
  /** For the reply being read now: pictures that don't load drop out before they are reached. */
  eager?: boolean;
}) => {
  const isStaticExport = useIsStaticExport();
  const numbered: NumberedImage[] = images.map((image, index) => ({ ...image, index }));

  if (isStaticExport) {
    return (
      <section aria-label="Images" className="w-full max-w-[48rem]">
        <p className="mb-1 text-xs font-medium text-muted-foreground">
          Images found ({images.length})
        </p>
        <PageLinks images={numbered} />
      </section>
    );
  }

  const queries = [...new Set(images.map(({ query }) => query))];

  return (
    <section aria-label="Images" className="flex w-full max-w-[48rem] flex-col gap-3">
      {queries.map((query) => (
        <ImageGroup
          key={query}
          messageId={messageId}
          images={numbered.filter((image) => image.query === query)}
          // One search needs no heading: the reply says what it is about.
          heading={queries.length > 1 ? query : undefined}
          limit={queries.length > 1 ? VISIBLE_IMAGES_PER_SEARCH : VISIBLE_IMAGES}
          eager={eager}
        />
      ))}
    </section>
  );
};

export default FoundImages;
