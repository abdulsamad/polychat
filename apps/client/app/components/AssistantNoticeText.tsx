import type { AssistantNotice } from '@/store';
import { cn } from '@/utils';
import type { ByokProvider } from '@/utils/byok-vault';
import { Button } from '@/components/ui/button';

interface AssistantNoticeTextProps {
  notice?: AssistantNotice | null;
  onAddProviderKey: (provider: ByokProvider) => void;
  className?: string;
}

/** What picking an assistant did to the model. Always mounted, so a new text is announced. */
const AssistantNoticeText = ({ notice, onAddProviderKey, className }: AssistantNoticeTextProps) => {
  const provider = notice?.provider;
  return (
    <p role="status" className={cn('text-xs text-muted-foreground', notice && className)}>
      {notice?.text}
      {provider && (
        <>
          {' '}
          <Button
            type="button"
            variant="link"
            // On touch its height would pull the text's lines apart, so it takes a line of its own.
            className="h-auto p-0 text-xs font-medium pointer-coarse:flex pointer-coarse:min-h-11"
            onClick={() => onAddProviderKey(provider)}>
            {provider === 'ollama' ? 'Add your server' : 'Add your key'}
          </Button>
        </>
      )}
    </p>
  );
};

export default AssistantNoticeText;
