import { useState } from 'react';
import type { FoundImage } from 'utils';

import { foundImageId } from '@/utils/chat-images';
import { useOpenChatImage } from '@/components/Thread/ChatImageViewer';
import { VIEWER_IMAGE_ATTRIBUTE } from '@/components/Message/ImageEditorDialog';
import { hostOf } from './Sources';
import { useIsStaticExport } from './static-export';

/** Addresses that did not load since the page opened, so the viewer skips them like the grid. */
export const unavailableImages = new Set<string>();

type NumberedImage = FoundImage & { index: number };

const PageLink = ({ image }: { image: FoundImage }) => (
  <a
    href={image.pageUrl}
    target="_blank"
    rel="noopener noreferrer"
    referrerPolicy="no-referrer"
    title={image.title}
    className="flex min-w-0 flex-col justify-center rounded-md px-1 py-1 text-xs leading-4 hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-11">
    {image.title ? <span className="truncate">{image.title}</span> : null}
    <span className="truncate text-muted-foreground">{hostOf(image.pageUrl)}</span>
  </a>
);

/**
 * Pictures an image search found. They load without asking, unlike an image the model links to
 * (MessageImage): their addresses come from the search service, so they can't carry chat text.
 * Each stays on its own site, so the link to its page always shows, and one that doesn't load is
 * left out. An exported file must not contact those sites, so it lists the pages instead.
 */
const FoundImages = ({ messageId, images }: { messageId: string; images: FoundImage[] }) => {
  const openChatImage = useOpenChatImage();
  const isStaticExport = useIsStaticExport();
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());

  const numbered: NumberedImage[] = images.map((image, index) => ({ ...image, index }));
  const shown = isStaticExport ? [] : numbered.filter(({ url }) => !failed.has(url));

  if (!shown.length) {
    return (
      <section aria-label="Images" className="w-full max-w-[48rem]">
        <p className="mb-1 text-xs font-medium text-muted-foreground">
          {isStaticExport
            ? `Images found (${images.length})`
            : "These images couldn't be shown here. See them on their pages:"}
        </p>
        <ul className="grid gap-x-3 sm:grid-cols-2">
          {numbered.map((image) => (
            <li key={image.url} className="min-w-0">
              <PageLink image={image} />
            </li>
          ))}
        </ul>
      </section>
    );
  }

  const groups = [...new Set(shown.map(({ query }) => query))].map((query) => ({
    query,
    images: shown.filter((image) => image.query === query),
  }));

  return (
    <section aria-label="Images" className="flex w-full max-w-[48rem] flex-col gap-3">
      {groups.map((group) => (
        <figure key={group.query} className="min-w-0">
          {/* One search needs no heading: the reply says what it is about. */}
          {groups.length > 1 && (
            <figcaption className="mb-1.5 truncate text-xs font-medium text-muted-foreground">
              {group.query}
            </figcaption>
          )}
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {group.images.map((image) => (
              <li key={image.url} className="min-w-0">
                <button
                  type="button"
                  aria-label={`Open image: ${image.title || hostOf(image.pageUrl)}`}
                  onClick={() => openChatImage?.(foundImageId(messageId, image.index))}
                  {...{ [VIEWER_IMAGE_ATTRIBUTE]: foundImageId(messageId, image.index) }}
                  className="block aspect-[4/3] w-full cursor-zoom-in overflow-hidden rounded-lg border border-border/70 bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <img
                    src={image.url}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onLoad={() => unavailableImages.delete(image.url)}
                    onError={() => {
                      unavailableImages.add(image.url);
                      setFailed((urls) => new Set(urls).add(image.url));
                    }}
                    className="size-full object-cover"
                  />
                </button>
                <PageLink image={image} />
              </li>
            ))}
          </ul>
        </figure>
      ))}
    </section>
  );
};

export default FoundImages;
