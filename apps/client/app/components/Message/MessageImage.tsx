import { useState } from 'react';
import { ImageIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { FullSize } from '@/components/ThreadExport/FullSize';
import { cn } from '@/utils';
import { useIsStaticExport } from './static-export';

/** Whether loading the image sends nothing to another site. */
const isOwnImage = (src: string) => {
  try {
    return new URL(src, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
};

const linkCard =
  'my-4 flex min-w-0 max-w-full flex-col items-start gap-2 rounded-xl border border-border bg-muted/30 p-3 text-xs text-muted-foreground';

/** What an exported file shows for a picture it can't hold: it never loads one from a site. */
export const PictureLink = ({ src, alt }: { src: string; alt?: string }) => (
  <span className={cn(linkCard, 'print-whole')}>
    <span className="font-medium text-foreground">{alt || 'Image from another site'}</span>
    <a
      href={src}
      target="_blank"
      rel="noreferrer noopener"
      className="text-primary underline underline-offset-4 [overflow-wrap:anywhere]">
      {src}
    </a>
  </span>
);

/** Marks a picture on this site, which the export reads into the file. */
export const SITE_PICTURE_ATTRIBUTE = 'data-site-picture';

/**
 * An image a reply links to. One from another site loads only when asked for: a page the model
 * read can have it write an image address that holds parts of the chat, and loading the image
 * would send them there. The whole address is shown, so the person can see what it carries.
 */
const MessageImage = ({ src, alt, title }: { src: string; alt?: string; title?: string }) => {
  const isStaticExport = useIsStaticExport();
  // The address allowed, not a flag, so another image in this place asks again.
  const [allowedSrc, setAllowedSrc] = useState<string>();

  if (!isOwnImage(src) && allowedSrc !== src) {
    if (isStaticExport) return <PictureLink src={src} alt={alt} />;
    return (
      <span className={linkCard}>
        <span className="font-medium text-foreground">{alt || 'Image from another site'}</span>
        <span>Loading it sends this address to that site.</span>
        <span className="[overflow-wrap:anywhere]">{src}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="pointer-coarse:min-h-11"
          onClick={(event) => {
            // The image can sit inside a link, which this press should not open.
            event.preventDefault();
            setAllowedSrc(src);
          }}>
          <ImageIcon aria-hidden="true" />
          Load image
        </Button>
      </span>
    );
  }

  const picture = (
    <img
      src={src}
      alt={alt || 'Image from assistant response'}
      title={title}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className="block h-auto max-h-[36rem] max-w-full object-contain"
    />
  );

  return (
    <figure
      {...(isStaticExport && { [SITE_PICTURE_ATTRIBUTE]: '' })}
      className="my-4 min-w-0 max-w-full overflow-hidden rounded-xl border border-border bg-muted/30">
      {isStaticExport ? (
        <FullSize label={`Open full size: ${alt || 'image'}`}>{picture}</FullSize>
      ) : (
        picture
      )}
      {alt && (
        <figcaption className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
          {alt}
        </figcaption>
      )}
    </figure>
  );
};

export default MessageImage;
