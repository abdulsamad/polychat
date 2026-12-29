import { CheckIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';

interface UseForNewChatsProps {
  name: string;
  isUsed: boolean;
  disabled: boolean;
  onUse: () => void;
}

/** Makes an assistant the one new chats start with, and shows which one is. */
const UseForNewChats = ({ name, isUsed, disabled, onUse }: UseForNewChatsProps) => (
  <Button
    type="button"
    variant={isUsed ? 'secondary' : 'outline'}
    size="sm"
    className="w-20 shrink-0 gap-1.5 pointer-coarse:h-11"
    aria-pressed={isUsed}
    disabled={disabled}
    onClick={() => !isUsed && onUse()}>
    {isUsed && <CheckIcon aria-hidden="true" className="size-3.5" />}
    {isUsed ? 'In use' : 'Use'}
    <span className="sr-only"> {name} for new chats</span>
  </Button>
);

export default UseForNewChats;
