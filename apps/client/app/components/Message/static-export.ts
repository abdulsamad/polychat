import { createContext, useContext } from 'react';

/**
 * Set while a chat is rendered once to a standalone HTML file (`utils/thread-export.ts`). The file
 * runs no script, so components that read it leave out their buttons and render in their final
 * state: code highlighted with token classes instead of the current theme, formulas as MathML.
 */
export const StaticExportContext = createContext(false);

export const useIsStaticExport = () => useContext(StaticExportContext);
