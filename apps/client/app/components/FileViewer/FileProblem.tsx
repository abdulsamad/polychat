import { Button } from '@/components/ui/button';
import { DEMO_FILE_PROBLEM } from '@/utils/demo-files';
import type { FileTextProblem } from '@/utils/file-text/read';
import type { PdfViewProblem } from '@/utils/pdf-view';
import type { SheetProblem } from '@/utils/sheet-view';
import { FILE_MISSING_TEXT } from '@/utils/stored-files';

export const problems: Record<
  FileTextProblem | PdfViewProblem | SheetProblem,
  { title: string; detail: string }
> = {
  missing: { title: FILE_MISSING_TEXT, detail: 'Attach it again to read it.' },
  'not-loaded': DEMO_FILE_PROBLEM,
  locked: {
    title: 'This PDF is locked with a password',
    detail: 'Download it and open it in an app that asks for the password.',
  },
  damaged: {
    title: "This file can't be read",
    detail: 'It may be damaged or locked with a password. You can still download it.',
  },
  'not-csv': {
    title: "This isn't a CSV file",
    detail: 'It may be another kind of file under this name. You can still download it.',
  },
  'too-slow': {
    title: 'This took too long, so it was stopped',
    detail: 'You can still download the file.',
  },
  unavailable: {
    title: "The file couldn't be opened here",
    detail: 'Reload the page and try again, or download the file.',
  },
};

const FileProblem = ({
  title,
  detail,
  onRetry,
}: {
  title: string;
  detail?: string;
  onRetry?: () => void;
}) => (
  <div className="flex flex-1 flex-col items-center justify-center gap-1 px-4 text-center">
    <h3 className="font-semibold">{title}</h3>
    {detail && <p className="text-sm text-muted-foreground">{detail}</p>}
    {onRetry && (
      <Button
        type="button"
        variant="outline"
        className="mt-3 pointer-coarse:h-11"
        onClick={onRetry}>
        Try again
      </Button>
    )}
  </div>
);

export default FileProblem;
