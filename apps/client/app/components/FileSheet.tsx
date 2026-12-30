import type { ComponentProps, ReactNode } from 'react';
import { XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/utils';

interface FileSheetProps extends Pick<
  ComponentProps<typeof DialogContent>,
  'onOpenAutoFocus' | 'onCloseAutoFocus'
> {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  /** For what needs the width, such as a sheet of many columns. */
  isWide?: boolean;
  /** Takes the height that is left, and scrolls by itself. */
  children: ReactNode;
}

/**
 * What a file opens in: a dialog, or a sheet on phones. Render it while it is closed too: which of
 * the two it is isn't known in its first render.
 */
const FileSheet = ({
  open,
  onClose,
  title,
  description,
  isWide,
  children,
  ...focusHandlers
}: FileSheetProps) => {
  const isMobile = useIsMobile();
  const change = (isOpen: boolean) => {
    if (!isOpen) onClose();
  };

  if (isMobile) {
    return (
      // Without autoFocus, focus stays on the button behind the sheet.
      <Drawer open={open} onOpenChange={change} autoFocus>
        <DrawerContent className="h-[92dvh]" {...focusHandlers}>
          <DrawerHeader className="relative border-b pr-14 text-left">
            <DrawerTitle className="leading-snug [overflow-wrap:anywhere]">{title}</DrawerTitle>
            <DrawerDescription>{description}</DrawerDescription>
            <DrawerClose asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close"
                className="absolute top-1 right-1 size-11">
                <XIcon />
              </Button>
            </DrawerClose>
          </DrawerHeader>
          {children}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent
        className={cn(
          'flex h-[min(85dvh,52rem)] max-w-3xl bg-background shadow-lg flex-col gap-0 overflow-hidden rounded-2xl p-0',
          isWide && 'h-[90dvh] w-[calc(100vw-3rem)] max-w-7xl',
          'short:h-[calc(100dvh-1rem)]'
        )}
        {...focusHandlers}>
        <DialogHeader className="border-b py-4 pr-12 pl-5 short:py-2">
          <DialogTitle className="leading-snug [overflow-wrap:anywhere]">{title}</DialogTitle>
          <DialogDescription className="short:sr-only">{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
};

export default FileSheet;
