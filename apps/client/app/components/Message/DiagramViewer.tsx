import { ScanIcon, ZoomInIcon, ZoomOutIcon } from 'lucide-react';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

import { Toolbar, ToolbarButton } from './PreviewToolbar';
import ZoomableImage from './ZoomableImage';

interface DiagramViewerProps {
  src: string;
  alt: string;
  /** The diagram's own size; read from the image when unknown. */
  width?: number;
  height?: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** A diagram full screen, to pan and zoom. It opens fitted every time. */
const DiagramViewer = ({ open, onOpenChange, ...image }: DiagramViewerProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="flex h-[90dvh] w-[calc(100vw-2rem)] max-w-6xl flex-col gap-0 overflow-hidden bg-background p-0 shadow-lg">
      <DialogTitle className="border-b px-4 py-3 pr-12 text-sm font-medium">Diagram</DialogTitle>
      <DialogDescription className="sr-only">
        Drag or use the arrow keys to move. Pinch, Ctrl and scroll, or the plus and minus keys zoom;
        double-click zooms in and back, 0 fits the diagram to the screen and 1 shows it at 100%.
      </DialogDescription>
      <ZoomableImage
        {...image}
        label="Diagram. Arrow keys move it; plus, minus and 0 zoom."
        viewportClassName="bg-code">
        {(zoom) => (
          <Toolbar>
            <p className="mr-auto hidden min-w-0 truncate text-xs text-code-foreground/70 sm:block">
              Drag to move. Pinch or Ctrl + scroll to zoom.
            </p>
            <ToolbarButton onClick={zoom.zoomOut} disabled={!zoom.canZoomOut} aria-label="Zoom out">
              <ZoomOutIcon className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton
              onClick={zoom.actualSize}
              disabled={!zoom.isReady}
              aria-label={`Zoom ${zoom.percent}%. Reset to 100%`}
              title="Reset to 100%"
              className="w-14 justify-center font-mono tabular-nums [font-variant-ligatures:none]">
              {zoom.percent}%
            </ToolbarButton>
            <ToolbarButton onClick={zoom.zoomIn} disabled={!zoom.canZoomIn} aria-label="Zoom in">
              <ZoomInIcon className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton onClick={zoom.fit} disabled={!zoom.isReady} aria-label="Fit to screen">
              <ScanIcon className="size-3.5" />
              Fit
            </ToolbarButton>
          </Toolbar>
        )}
      </ZoomableImage>
    </DialogContent>
  </Dialog>
);

export default DiagramViewer;
