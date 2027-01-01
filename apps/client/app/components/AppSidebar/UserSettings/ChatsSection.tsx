import { useId, type Ref } from 'react';
import { ImportIcon, MessagesSquareIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import SettingsCard from '@/components/SettingsCard';

interface ChatsSectionProps {
  sectionRef: Ref<HTMLElement>;
  /** Opens the file picker; the import itself runs in the sidebar, which also takes dropped files. */
  onImport: () => void;
}

const ChatsSection = ({ sectionRef, onImport }: ChatsSectionProps) => {
  const descriptionId = useId();

  return (
    <SettingsCard
      ref={sectionRef}
      icon={MessagesSquareIcon}
      title="Chats"
      description="Add chats you exported as JSON from a chat's menu."
      descriptionId={descriptionId}>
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
      <p className="mt-2.5 text-xs text-muted-foreground max-md:hidden">
        Or drop exported .json files on the sidebar.
      </p>
    </SettingsCard>
  );
};

export default ChatsSection;
