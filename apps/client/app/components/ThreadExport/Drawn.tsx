import { useId, type CSSProperties, type ReactNode } from 'react';

import type {
  DrawnChart as Chart,
  DrawnDiagram as Diagram,
  DrawnImage,
} from '@/components/Message/static-export';
import { FullSize } from './FullSize';

/** The charts and diagrams of an exported file, as `draw.tsx` drew them. Its CSS is there too. */

/** Folded under a drawing: the numbers or code behind it. */
export const Fold = ({
  name,
  about,
  className,
  children,
}: {
  name: 'data' | 'code';
  /** What it belongs to, for screen readers. */
  about: string;
  className?: string;
  children: ReactNode;
}) => (
  <details className={className}>
    <summary className="drawn-toggle text-xs text-muted-foreground hover:text-foreground">
      <span className="drawn-show">Show {name}</span>
      <span className="drawn-hide">Hide {name}</span>
      <span className="sr-only"> for {about}</span>
    </summary>
    {children}
  </details>
);

export const DrawnChart = ({ chart }: { chart: Chart }) => {
  const id = useId().replace(/[^\w-]/g, '');
  return (
    <div className="drawn-chart">
      {(['wide', 'narrow'] as const).map((size) => (
        <div
          key={size}
          className={`drawn-${size}`}
          // Read out of what React drew, with its text escaped.
          dangerouslySetInnerHTML={{ __html: chart[size](`${id}${size[0]}`) }}
        />
      ))}
    </div>
  );
};

export const DrawnDiagram = ({
  diagram: { light, dark, alt, start },
  isSvg,
}: {
  diagram: Diagram;
  isSvg: boolean;
}) => {
  const draw = ({ src, width, height }: DrawnImage, className?: string) => (
    <img src={src} width={width} height={height} alt={alt} className={className} />
  );
  const { width, height } = light;
  return (
    // An SVG gets a white page, as when it is opened in a browser tab.
    <div className={isSvg ? 'drawn-diagram bg-white' : 'drawn-diagram bg-code'}>
      <FullSize
        label={isSvg ? 'Open the picture full size' : 'Open the diagram full size'}
        size={width && height ? { width, height } : undefined}
        fits={isSvg}
        grows={isSvg}
        background={isSvg ? '#fff' : 'hsl(var(--code))'}>
        <div className="drawn-image">
          {draw(light, dark && 'drawn-light')}
          {dark && draw(dark, 'drawn-dark')}
          {start && (
            <i
              className="drawn-start"
              style={{ left: `${start.x * 100}%`, top: `${start.y * 100}%` }}
            />
          )}
        </div>
      </FullSize>
      {width && (
        <div className="drawn-hint" aria-hidden="true">
          <p style={{ '--drawn-width': `${width}px` } as CSSProperties}>
            <span className="drawn-click">Open full size</span>
            <span className="drawn-tap">Tap for full size</span>
          </p>
        </div>
      )}
    </div>
  );
};
