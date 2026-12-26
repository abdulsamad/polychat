import { cn } from '@/utils';

/** Our own drawing, not the makers' logos. White text is readable on every color. */
const COLORS: Record<string, string> = {
  doc: '#2563c9',
  docx: '#2563c9',
  xls: '#15803d',
  xlsx: '#15803d',
  ppt: '#c2410c',
  pptx: '#c2410c',
  pdf: '#c8242b',
  csv: '#0f766e',
  json: '#7c3aed',
  parquet: '#a21caf',
};
/** For extensions too long for the band. */
const SHORT_LABELS: Record<string, string> = { markdown: 'MD', parquet: 'PARQ' };
const OTHER_COLOR = '#475569';

/** The file's own extension when it is short enough to read. Digits alone are a date or a version. */
const getType = (name: string) => {
  const extension =
    name.match(/\.(markdown|parquet|(?=\d*[a-z])[a-z0-9]{1,4})$/i)?.[1].toLowerCase() ?? '';
  return {
    label: SHORT_LABELS[extension] ?? extension.toUpperCase(),
    color: COLORS[extension] ?? OTHER_COLOR,
  };
};

/** A page with the file's type on it. Decorative: the name beside it says the same. */
const FileTypeIcon = ({ name, className }: { name: string; className?: string }) => {
  const { label, color } = getType(name);

  return (
    <svg
      viewBox="0 0 40 44"
      aria-hidden="true"
      className={cn('size-10 shrink-0 select-none', className)}>
      <path
        d="M9 1.5h15.5L35 12v27a3.5 3.5 0 0 1-3.5 3.5H9A3.5 3.5 0 0 1 5.5 39V5A3.5 3.5 0 0 1 9 1.5Z"
        className="fill-card stroke-muted-foreground/60"
        strokeWidth="1.5"
      />
      <path
        d="M24.5 1.5V9a3 3 0 0 0 3 3H35"
        className="fill-muted stroke-muted-foreground/60"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {label ? (
        <>
          <rect x="1" y="20" width="38" height="15" rx="3.5" fill={color} />
          <text
            x="20"
            y="31.2"
            textAnchor="middle"
            fill="#fff"
            fontSize="10.5"
            fontWeight="700"
            letterSpacing="0.2"
            // The app's font may not have loaded, so a long label is held to the band.
            {...(label.length > 3 && { textLength: 32, lengthAdjust: 'spacingAndGlyphs' })}>
            {label}
          </text>
        </>
      ) : (
        <path
          d="M12.5 21h15M12.5 27h15M12.5 33h9"
          className="stroke-muted-foreground/60"
          strokeWidth="2"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
};

export default FileTypeIcon;
