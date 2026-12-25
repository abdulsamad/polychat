import { createContext, useContext } from 'react';
import type { PythonChart } from 'utils';

/** A chart's drawings as markup. Its ids start with the prefix, so a page can hold it twice. */
export type DrawnChart = Record<'wide' | 'narrow', (idPrefix: string) => string>;

export interface DrawnImage {
  src: string;
  width?: number;
  height?: number;
}

export interface DrawnDiagram {
  light: DrawnImage;
  /** A diagram has colors for a dark page. An SVG has only its own. */
  dark?: DrawnImage;
  alt: string;
  /** Where its first box is, as shares of its size. */
  start?: { x: number; y: number };
}

export type DiagramKind = 'mermaid' | 'svg';

/** What `components/ThreadExport/draw.tsx` drew for a file. Nothing found means it can't be drawn. */
export interface Drawings {
  getChart: (chart: PythonChart) => DrawnChart | undefined;
  getDiagram: (kind: DiagramKind, code: string) => DrawnDiagram | undefined;
}

/**
 * Set while a chat is rendered once to a standalone HTML file (`utils/thread-export.ts`). The file
 * runs no script, so components that read it leave out their buttons and render in their final
 * state: code highlighted with token classes instead of the current theme, formulas as MathML, and
 * charts and diagrams as they were drawn beforehand.
 */
export const StaticExportContext = createContext<{ drawings: Drawings } | null>(null);

export const useIsStaticExport = () => useContext(StaticExportContext) !== null;

export const useExportDrawings = () => useContext(StaticExportContext)?.drawings;
