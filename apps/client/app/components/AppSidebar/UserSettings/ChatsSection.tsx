import { useId, type Ref } from 'react';
import { ImportIcon, MessagesSquareIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';

interface ChatsSectionProps {
  sectionRef: Ref<HTMLElement>;
  /** Opens the file picker; the import itself runs in the sidebar, which also takes dropped files. */
  onImport: () => void;
}

const ChatsSection = ({ sectionRef, onImport }: ChatsSectionProps) => {
  const descriptionId = useId();

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="outline-none rounded-xl border border-border/60 bg-muted/20 p-4">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <MessagesSquareIcon className="size-4" />
        </span>
        <div>
          <h2 className="text-sm font-semibold">Chats</h2>
          <p id={descriptionId} className="text-xs text-muted-foreground">
            Add chats you exported as JSON from a chat's menu.
          </p>
        </div>
      </div>
      <Button
        type="button"
        variant="outline"
        className="pointer-coarse:h-11"
        aria-describedby={descriptionId}
        onClick={onImport}>
        <ImportIcon className="mr-2 size-4" />
        Import chats
      </Button>
      {/* Below md the sidebar is a closed sheet, so there is nowhere to drop. */}
      <p className="mt-2 text-xs text-muted-foreground max-md:hidden">
        Or drop exported .json files on the sidebar.
      </p>
    </section>
  );
};

export default ChatsSection;
