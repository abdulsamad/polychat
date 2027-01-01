import type { ReactNode } from 'react';

import { cn } from '@/utils';
import SteadyText from '@/components/SteadyText';

interface SettingRowProps {
  label: ReactNode;
  labelId: string;
  caption?: string;
  /** What other choices make the caption say: the flat row keeps room for the longest. */
  otherCaptions?: readonly string[];
  captionId: string;
  /** The label and its control on one line, instead of the control below. */
  isFlat?: boolean;
  /** Detail behind an icon beside the label. */
  info?: ReactNode;
  /** Left out when there is nothing to choose, and the caption says why. */
  children?: ReactNode;
}

/** A setting's name, its control and a line about what the choice does. */
const SettingRow = ({
  label,
  labelId,
  caption,
  otherCaptions,
  captionId,
  isFlat = false,
  info,
  children,
}: SettingRowProps) => {
  const name = (
    <span
      id={labelId}
      className={cn('flex items-center text-sm font-medium text-foreground', !isFlat && 'min-h-6')}>
      {label}
    </span>
  );

  return (
    <div className={cn('grid', isFlat ? 'gap-1' : 'gap-2.5')}>
      {isFlat ? (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2">
          <span className="flex items-center gap-1">
            {name}
            {info}
          </span>
          {children}
        </div>
      ) : (
        <>
          {name}
          {children}
        </>
      )}
      {isFlat && caption && <SteadyText id={captionId} text={caption} others={otherCaptions} />}
      {!isFlat && caption && (
        <p id={captionId} className="text-xs text-muted-foreground">
          {caption}
        </p>
      )}
    </div>
  );
};

export default SettingRow;
