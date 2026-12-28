import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  DownloadIcon,
  ImageIcon,
  Maximize2Icon,
  RotateCcwIcon,
  TriangleAlertIcon,
  XIcon,
} from 'lucide-react';
import { useTheme } from 'next-themes';
import { toast } from 'sonner';
import { POLYCHAT_APP_NAME } from 'utils';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { useBackDismissRef } from '@/hooks/useBackDismiss';
import { useFullScreen } from '@/hooks/useFullScreen';
import { cn, downloadBlob } from '@/utils';
import {
  buildHtmlPreviewDocument,
  describePreviewBlocks,
  readPreviewBlocks,
  readPreviewHeight,
  type PreviewBlock,
  type PreviewKind,
} from '@/utils/code-preview';
import {
  describeDiagram,
  getSvgDisplaySize,
  renderDiagram,
  toSvgImage,
  type SvgImage,
} from '@/utils/diagram';

import DiagramViewer from './DiagramViewer';
import { Toolbar, ToolbarButton } from './PreviewToolbar';

const PreviewError = ({ title, detail }: { title: string; detail: string }) => (
  <div role="alert" className="flex min-h-40 flex-col items-center justify-center gap-1.5 p-4">
    <p className="flex items-center gap-2 text-sm font-medium text-code-foreground">
      <TriangleAlertIcon className="size-4 shrink-0" />
      {title}
    </p>
    {/* Mermaid points at the fault with a caret under the line, so keep its spacing. */}
    <pre className="max-h-40 max-w-full overflow-auto font-mono text-xs leading-5 whitespace-pre-wrap text-code-foreground/70 [font-variant-ligatures:none] [overflow-wrap:anywhere]">
      {detail}
    </pre>
  </div>
);

const errorMessage = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).trim() || 'Unknown error';

const initialHtmlHeight = 360;

/**
 * One run of an HTML block. The sandbox leaves out allow-same-origin, so the page gets an opaque
 * origin: it cannot reach this app's DOM, storage (where keys live), cookies or other tabs, and
 * the server sees it as a foreign origin. allow-forms only lets submit handlers run; the page's
 * policy still blocks the post itself. No modals, popups or top-level navigation.
 */
const PreviewFrame = ({
  srcDoc,
  fitContent = false,
  onBlocked,
  restartHint,
  className,
}: {
  srcDoc: string;
  /** Grow with the page, within bounds, instead of filling the parent. */
  fitContent?: boolean;
  /** What the page has tried so far that the preview blocks. */
  onBlocked: (blocks: PreviewBlock[]) => void;
  /** How to run the page again from where the frame is, once it stopped. */
  restartHint: string;
  className?: string;
}) => {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(initialHtmlHeight);
  const loads = useRef(0);
  const [hasLeft, setHasLeft] = useState(false);

  // A layout effect, so the listener is in place before the frame starts loading its page: a page
  // can report what was blocked while it is still being read.
  useLayoutEffect(() => {
    const onMessage = (event: MessageEvent) => {
      // Every sandboxed frame's origin is "null", so trust only this frame's window.
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return;
      const blocks = readPreviewBlocks(event.data);
      if (blocks.length) {
        onBlocked(blocks);
        return;
      }
      const nextHeight = fitContent ? readPreviewHeight(event.data) : undefined;
      if (nextHeight !== undefined) setHeight(nextHeight);
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [fitContent, onBlocked]);

  // The page itself loads once. Another load means it navigated away, and the new page sits outside
  // the preview's policy, shown inline with no address bar: stop it rather than show it.
  if (hasLeft) {
    return (
      <div
        role="status"
        className={cn(
          'flex min-h-40 items-center justify-center bg-code p-4 text-center text-sm text-code-foreground/80',
          className
        )}>
        The page tried to open another page, so the preview stopped. {restartHint}
      </div>
    );
  }

  return (
    <iframe
      ref={frameRef}
      title="HTML preview"
      sandbox="allow-scripts allow-forms"
      referrerPolicy="no-referrer"
      srcDoc={srcDoc}
      onLoad={() => {
        loads.current += 1;
        if (loads.current > 1) setHasLeft(true);
      }}
      style={fitContent ? { height } : undefined}
      // Pages assume a white canvas, as in a browser tab, whatever the app's theme.
      className={cn('block w-full border-0 bg-white', className)}
    />
  );
};

/** Offers to load the images a preview's policy blocked, for this preview only. */
const BlockedImagesBar = ({ onLoad }: { onLoad: () => void }) => (
  <Toolbar>
    <p role="status" className="mr-auto min-w-0 text-xs text-code-foreground/70">
      Images from other sites are blocked. Those sites can see your IP address.
    </p>
    <ToolbarButton onClick={onLoad}>
      <ImageIcon className="size-3.5" />
      Load images
    </ToolbarButton>
  </Toolbar>
);

/** Says why parts of the page may not work here. */
const BlockedActionsBar = ({ children }: { children: string }) => (
  <Toolbar>
    <p role="status" className="mr-auto min-w-0 py-1 text-xs text-code-foreground/70">
      {children}
    </p>
  </Toolbar>
);

const HtmlPreview = ({ code }: { code: string }) => {
  const [run, setRun] = useState(0);
  const fullScreen = useFullScreen();
  const backDismissRef = useBackDismissRef<HTMLDivElement>();
  const [remoteImages, setRemoteImages] = useState(false);
  const [blocks, setBlocks] = useState<PreviewBlock[]>([]);
  const srcDoc = useMemo(
    () => buildHtmlPreviewDocument(code, { remoteImages }),
    [code, remoteImages]
  );
  // The page repeats its list with every height report, and full screen runs a page of its own.
  const onBlocked = useCallback(
    (next: PreviewBlock[]) =>
      setBlocks((current) =>
        next.every((block) => current.includes(block))
          ? current
          : [...new Set([...current, ...next])]
      ),
    []
  );
  const blockedActions = describePreviewBlocks(blocks);
  const blockedBars = (
    <>
      {blockedActions && <BlockedActionsBar>{blockedActions}</BlockedActionsBar>}
      {blocks.includes('images') && !remoteImages && (
        <BlockedImagesBar onLoad={() => setRemoteImages(true)} />
      )}
    </>
  );
  // A new document in the same frame counts as the page navigating away, so each policy gets its
  // own frame.
  const frameKey = `${run}-${remoteImages}`;

  return (
    <Dialog
      open={fullScreen.isOpen}
      onOpenChange={(open) => (open ? fullScreen.open() : fullScreen.close())}>
      <PreviewFrame
        key={frameKey}
        srcDoc={srcDoc}
        fitContent
        onBlocked={onBlocked}
        restartHint="Restart to run it again."
      />
      {blockedBars}
      <Toolbar>
        <p className="mr-auto min-w-0 truncate text-xs text-code-foreground/70">
          Runs in a sandbox, cut off from {POLYCHAT_APP_NAME} and your keys.
        </p>
        <DialogTrigger asChild>
          <ToolbarButton aria-label="Full screen">
            <Maximize2Icon className="size-3.5" />
            <span className="hidden sm:inline">Full screen</span>
          </ToolbarButton>
        </DialogTrigger>
        <ToolbarButton
          onClick={() => {
            setBlocks([]);
            setRun((count) => count + 1);
          }}>
          <RotateCcwIcon className="size-3.5" />
          Restart
        </ToolbarButton>
      </Toolbar>
      <DialogPortal>
        <DialogPrimitive.Content
          ref={backDismissRef}
          // Focus starts on the viewer, not in the page, which would keep Escape to itself.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
          className="fixed inset-0 z-50 flex h-dvh flex-col bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] outline-none">
          <DialogTitle className="sr-only">HTML preview</DialogTitle>
          <DialogDescription className="sr-only">
            The page runs again here, in the same sandbox as in the reply.
          </DialogDescription>
          {/* A fresh run: moving a frame between places reloads it anyway. */}
          <PreviewFrame
            key={frameKey}
            srcDoc={srcDoc}
            onBlocked={onBlocked}
            restartHint="Close full screen and open it again to restart."
            className="min-h-0 flex-1"
          />
          {blockedBars}
          {/* Always there: Escape does not reach the app while the page has the focus, and the
                page cannot draw over it. Its own colors, to show on any page. */}
          <DialogClose asChild>
            <Button
              type="button"
              size="icon"
              title="Close full screen"
              aria-label="Close full screen"
              className="absolute top-[calc(0.75rem+env(safe-area-inset-top))] right-[calc(0.75rem+env(safe-area-inset-right))] size-11 rounded-full border border-white/30 bg-black/60 text-white hover:bg-black/80">
              <XIcon />
            </Button>
          </DialogClose>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
};

/** The markup with a background, so a diagram drawn for a dark theme reads on its own. */
const withBackground = (markup: string, color: string) => {
  const document = new DOMParser().parseFromString(markup, 'image/svg+xml');
  document.documentElement.style.backgroundColor = color;
  return new XMLSerializer().serializeToString(document);
};

/** Draws the image at twice its size, within canvas limits, on the given background. */
const toPngBlob = async ({ src, width, height }: SvgImage, background: string) => {
  const image = new Image();
  image.src = src;
  await image.decode();

  const naturalWidth = width ?? image.naturalWidth;
  const naturalHeight = height ?? image.naturalHeight;
  const scale = Math.min(2, 8192 / Math.max(naturalWidth, naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(naturalWidth * scale);
  canvas.height = Math.round(naturalHeight * scale);

  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is not available');
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  // Some browsers refuse to export a canvas that drew SVG with HTML labels; that rejects here.
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('PNG export failed'))),
      'image/png'
    )
  );
};

type DiagramState =
  | { status: 'loading' }
  | { status: 'ready'; image: SvgImage }
  | { status: 'error'; message: string };

const MermaidPreview = ({ code, name }: { code: string; name: string }) => {
  const { resolvedTheme } = useTheme();
  const theme = resolvedTheme === 'light' ? 'default' : 'dark';
  // Mermaid uses the id in CSS selectors, so keep only characters that are safe there.
  const id = `mermaid-${useId().replace(/[^\w-]/g, '')}`;
  const [state, setState] = useState<DiagramState>({ status: 'loading' });
  const [isFullScreen, setIsFullScreen] = useState(false);
  const canvasRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let isCurrent = true;
    setState({ status: 'loading' });

    renderDiagram(code, theme, id).then(
      (image) => isCurrent && setState({ status: 'ready', image }),
      (error: unknown) => isCurrent && setState({ status: 'error', message: errorMessage(error) })
    );

    return () => {
      isCurrent = false;
    };
  }, [code, theme, id]);

  if (state.status === 'loading') {
    return (
      <div className="flex min-h-40 items-center justify-center gap-2 text-sm text-code-foreground/75">
        <Spinner aria-hidden="true" />
        Drawing diagram...
      </div>
    );
  }

  if (state.status === 'error') {
    return <PreviewError title="This diagram could not be drawn" detail={state.message} />;
  }

  const { image } = state;
  const alt = describeDiagram(code);
  // Saved files keep the background the diagram was drawn for.
  const background = () =>
    canvasRef.current ? getComputedStyle(canvasRef.current).backgroundColor : '#ffffff';

  const saveSvg = () =>
    downloadBlob(
      new Blob([withBackground(image.markup, background())], { type: 'image/svg+xml' }),
      `${name}.svg`
    );

  const savePng = async () => {
    try {
      downloadBlob(await toPngBlob(image, background()), `${name}.png`);
    } catch {
      toast.error('PNG download is not available in this browser. Download the SVG instead.');
    }
  };

  return (
    <div>
      <div ref={canvasRef} className="flex justify-center bg-code p-4">
        <img
          src={image.src}
          width={image.width}
          height={image.height}
          alt={alt}
          draggable={false}
          className="h-auto max-w-full"
        />
      </div>
      <Toolbar>
        <ToolbarButton onClick={() => setIsFullScreen(true)} aria-label="Full screen">
          <Maximize2Icon className="size-3.5" />
          <span className="hidden sm:inline">Full screen</span>
        </ToolbarButton>
        <ToolbarButton onClick={saveSvg} aria-label="Download diagram as SVG">
          <DownloadIcon className="size-3.5" />
          SVG
        </ToolbarButton>
        <ToolbarButton onClick={() => void savePng()} aria-label="Download diagram as PNG">
          <DownloadIcon className="size-3.5" />
          PNG
        </ToolbarButton>
      </Toolbar>
      <DiagramViewer
        open={isFullScreen}
        onOpenChange={setIsFullScreen}
        src={image.src}
        alt={alt}
        width={image.width}
        height={image.height}
      />
    </div>
  );
};

const SvgPreview = ({ code }: { code: string }) => {
  const result = useMemo(() => {
    try {
      return { image: toSvgImage(code) };
    } catch (error) {
      return { error: errorMessage(error) };
    }
  }, [code]);
  const [failedSrc, setFailedSrc] = useState<string>();

  if (!result.image || failedSrc === result.image.src) {
    return (
      <PreviewError
        title="This SVG could not be shown"
        detail={result.error ?? 'The browser could not read it as an image.'}
      />
    );
  }

  const { image } = result;
  const size = getSvgDisplaySize(image);

  return (
    // A white canvas, as when the file is opened in a browser tab.
    <div className="flex justify-center bg-white p-4">
      <img
        src={image.src}
        width={size.width}
        height={size.height}
        alt="Image drawn from the SVG code"
        draggable={false}
        onError={() => setFailedSrc(image.src)}
        className="h-auto max-h-[36rem] max-w-full object-contain"
      />
    </div>
  );
};

const CodePreview = ({ code, kind, name }: { code: string; kind: PreviewKind; name: string }) => {
  if (kind === 'html') return <HtmlPreview code={code} />;
  if (kind === 'svg') return <SvgPreview code={code} />;
  return <MermaidPreview code={code} name={name} />;
};

export default CodePreview;
