import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PythonChart as PythonChartData } from 'utils';

import type { IMessage } from '@/store';
import PythonChart from '@/components/Message/PythonChart';
import { DrawsForFileContext } from '@/components/Message/PythonChartPointer';
import {
  StaticExportContext,
  type DiagramKind,
  type Drawings,
  type DrawnChart,
  type DrawnDiagram,
  type DrawnImage,
} from '@/components/Message/static-export';
import Text from '@/components/Message/Text';
import {
  describeDiagram,
  drawDiagram,
  getSvgDisplaySize,
  toSvgImage,
  type SvgImage,
} from '@/utils/diagram';
import {
  countDrawnParts,
  holdsPictures,
  shortenNumbers,
  toCompactSvgUrl,
} from '@/utils/export-svg';
import type { addMermaidFrame } from '@/utils/mermaid-frame';
import { drawSvgPicture } from '@/utils/svg-picture';

export type { Drawings };

/** As wide as a chart gets in the app, and as narrow as on a small phone. */
const WIDTHS = { wide: 742, narrow: 300 };
/** Some diagrams take their width from the page. */
const DIAGRAM_ROOM = 1_000;
const CHART_LIMIT_MS = 5_000;
const DIAGRAM_LIMIT_MS = 6_000;
const MAX_SVG_PARTS = 20_000;
/** Loaded once, over whatever connection there is. */
const LOAD_LIMIT_MS = 20_000;

/** What the chart library measures text with. It makes another when it needs one. */
const RULER_ID = 'recharts_measurement_span';

/** The browser gets to paint and to take a press on Cancel. A hidden tab has no frames. */
const breathe = async (signal: AbortSignal) => {
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 60);
    requestAnimationFrame(() =>
      setTimeout(() => {
        clearTimeout(timer);
        resolve();
      })
    );
  });
  signal.throwIfAborted();
};

/** Waits for work until the export is cancelled or it takes too long. */
const within = async <Result,>(
  work: Promise<Result>,
  limit: number,
  signal: AbortSignal
): Promise<Result> => {
  signal.throwIfAborted();
  const ended = new AbortController();
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        const timer = setTimeout(() => reject(new Error('It took too long')), limit);
        const cancel = () => reject(signal.reason);
        signal.addEventListener('abort', cancel, { signal: ended.signal });
        ended.signal.addEventListener('abort', () => clearTimeout(timer));
      }),
    ]);
  } finally {
    ended.abort();
  }
};

/** Resolves once nothing in it has changed for a moment: charts draw themselves in steps. */
const settle = (element: Element) =>
  new Promise<void>((resolve) => {
    let timer: ReturnType<typeof setTimeout>;
    const finish = () => {
      observer.disconnect();
      resolve();
    };
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(finish, 50);
    };
    const observer = new MutationObserver(wait);
    observer.observe(element, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    wait();
  });

/** A place to draw in and measure, which nobody sees, reaches or hears. */
const createStage = () => {
  const stage = document.createElement('div');
  stage.inert = true;
  stage.setAttribute('aria-hidden', 'true');
  stage.style.cssText =
    'position:fixed;top:0;left:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none;contain:layout paint';
  document.body.append(stage);
  return stage;
};

const addRoom = (stage: Element, width: number) => {
  const room = document.createElement('div');
  room.style.width = `${width}px`;
  stage.append(room);
  return room;
};

/** The drawing without what only the live chart needs, so it can grow and shrink with the page. */
const tidyChart = (drawing: Element) => {
  const plot = drawing.querySelector('.relative');
  plot?.classList.add('drawn-plot');
  const picture = plot?.querySelector('svg[role=img]');
  if (plot && picture) {
    const container = picture.closest<HTMLElement>('[data-chart]');
    if (container) {
      // The colors of its series, from the rule the chart carries for itself.
      const colors = container.querySelector('style')?.textContent ?? '';
      for (const [, name, color] of colors.matchAll(/(--color-s\d+): ([^;]+);/g)) {
        container.style.setProperty(name, color);
      }
      container.style.removeProperty('height');
      container.replaceChildren(picture);
    }
    const [width, height] = [picture.getAttribute('width'), picture.getAttribute('height')];
    if (!picture.hasAttribute('viewBox')) picture.setAttribute('viewBox', `0 0 ${width} ${height}`);
    picture.removeAttribute('style');
    picture.classList.add('drawn-picture');
  }
  drawing.querySelectorAll('title:empty,desc:empty').forEach((element) => element.remove());
  shortenNumbers(drawing);
};

const LINKS_TO_ID = /url\((["']?)#([^"')]+)\1\)/g;

/** Its markup with ids of its own, since a page can hold the same drawing more than once. */
const createMarkup = (drawing: Element) => (idPrefix: string) => {
  const copy = drawing.cloneNode(true) as Element;
  const ids = new Map<string, string>();
  const rename = (id: string) => {
    if (!ids.has(id)) ids.set(id, `${idPrefix}-${ids.size}`);
    return ids.get(id)!;
  };
  for (const element of copy.querySelectorAll('*')) {
    for (const { name, value } of [...element.attributes]) {
      if (name === 'id' || name === 'data-chart') element.setAttribute(name, rename(value));
      else if (value.includes('url(')) {
        element.setAttribute(
          name,
          value.replace(LINKS_TO_ID, (_, _quote, id: string) => `url(#${rename(id)})`)
        );
      }
    }
  }
  return copy.innerHTML;
};

/** Charts are found again by what they show. */
const getChartKey = (chart: PythonChartData) => JSON.stringify(chart);

const drawChart = async (
  chart: PythonChartData,
  stage: Element,
  signal: AbortSignal
): Promise<DrawnChart> => {
  const drawAt = async (width: number) => {
    const room = addRoom(stage, width);
    let failure: { error: unknown } | undefined;
    const root = createRoot(room, {
      onUncaughtError: (error) => {
        failure = { error };
      },
    });
    try {
      flushSync(() =>
        root.render(
          <DrawsForFileContext value>
            <PythonChart chart={chart} />
          </DrawsForFileContext>
        )
      );
      await within(settle(room), CHART_LIMIT_MS, signal);
      if (failure) throw failure.error;
      const drawing = room.firstElementChild?.firstElementChild?.cloneNode(true) as
        Element | undefined;
      if (!drawing?.hasChildNodes()) throw new Error('The chart is empty');
      tidyChart(drawing);
      return createMarkup(drawing);
    } finally {
      root.unmount();
      room.remove();
    }
  };
  // Names are fitted by their width, so the app's font has to be here for the letters they use.
  const { fontFamily } = getComputedStyle(document.body);
  const fonts = document.fonts.load(`12px ${fontFamily}`, getChartKey(chart));
  await within(fonts, CHART_LIMIT_MS, signal).catch(() => undefined);
  const wide = await drawAt(WIDTHS.wide);
  await breathe(signal);
  return { wide, narrow: await drawAt(WIDTHS.narrow) };
};

/** With its size written into it: without one, an image in a file can shrink to nothing. */
const toImage = ({
  markup,
  width,
  height,
}: Pick<SvgImage, 'markup' | 'width' | 'height'>): DrawnImage => {
  const drawing = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const root = drawing.documentElement;
  if (width && height) {
    if (!root.hasAttribute('viewBox')) {
      const [across, down] = [root.getAttribute('width'), root.getAttribute('height')];
      root.setAttribute('viewBox', `0 0 ${parseFloat(across!)} ${parseFloat(down!)}`);
    }
    root.setAttribute('width', String(width));
    root.setAttribute('height', String(height));
    root.style.removeProperty('max-width');
  }
  return { src: toCompactSvgUrl(new XMLSerializer().serializeToString(drawing)), width, height };
};

/** Where the first box of a flowchart is, which opens in view when the diagram is full size. */
const findStart = (markup: string, room: Element) => {
  const drawing = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
  room.replaceChildren(room.ownerDocument.importNode(drawing, true));
  const picture = room.querySelector('svg');
  const box = picture?.querySelector('.node')?.getBoundingClientRect();
  const whole = picture?.getBoundingClientRect();
  room.replaceChildren();
  if (!box || !whole?.width || !whole.height) return undefined;
  const toShare = (place: number) => Math.round(Math.min(1, Math.max(0, place)) * 1000) / 1000;
  return {
    x: toShare((box.x + box.width / 2 - whole.x) / whole.width),
    y: toShare((box.y + box.height / 2 - whole.y) / whole.height),
  };
};

type MermaidFrame = ReturnType<typeof addMermaidFrame>;

/** One frame draws every diagram. One that failed or hangs is replaced for the next. */
const createDiagramDrawer = (stage: Element, signal: AbortSignal) => {
  let room: Element | undefined;
  let current: Promise<MermaidFrame> | undefined;
  let count = 0;
  let hasLoaded = false;
  let isUnavailable = false;
  const open = async () => {
    const { addMermaidFrame } = await import('@/utils/mermaid-frame');
    room = addRoom(stage, DIAGRAM_ROOM);
    return addMermaidFrame(room);
  };

  return async (code: string): Promise<DrawnDiagram> => {
    // One failed load is enough to wait for.
    if (isUnavailable) throw new Error('Mermaid did not load');
    try {
      const { frame, ready } = await within((current ??= open()), LOAD_LIMIT_MS, signal);
      const mermaid = await within(ready, LOAD_LIMIT_MS, signal);
      hasLoaded = true;
      const id = `drawn-diagram-${(count += 1)}`;
      const drawIn = async (theme: 'default' | 'dark') => {
        const image = await within(
          drawDiagram(mermaid, code, theme, `${id}-${theme}`, ['themeCSS']),
          DIAGRAM_LIMIT_MS,
          signal
        );
        const drawing = new DOMParser().parseFromString(image.markup, 'image/svg+xml');
        if (holdsPictures(drawing.documentElement)) throw new Error('It holds a picture');
        shortenNumbers(drawing.documentElement);
        return { ...image, markup: new XMLSerializer().serializeToString(drawing) };
      };
      const light = await drawIn('default');
      await breathe(signal);
      const dark = await drawIn('dark');
      return {
        light: toImage(light),
        dark: toImage(dark),
        alt: describeDiagram(code),
        start: findStart(light.markup, frame.contentDocument!.body),
      };
    } catch (error) {
      room?.remove();
      current = undefined;
      isUnavailable = !hasLoaded;
      throw error;
    }
  };
};

const ANIMATED = /<(?:animate|set\b)|@keyframes/i;

/** A picture of it, so the drawing itself never reaches who opens the file. */
const drawSvg = async (
  code: string,
  stage: Element,
  signal: AbortSignal
): Promise<DrawnDiagram> => {
  const image = toSvgImage(code);
  const { documentElement } = new DOMParser().parseFromString(image.markup, 'image/svg+xml');
  if (countDrawnParts(documentElement) > MAX_SVG_PARTS) throw new Error('It is too much to draw');
  // What browsers use for one that names no size.
  const { width = 300, height = 150 } = getSvgDisplaySize(image);
  const { src } = toImage({ markup: image.markup, width, height });
  const ended = new AbortController();
  const room = addRoom(stage, DIAGRAM_ROOM);
  try {
    const picture = await within(
      drawSvgPicture(
        { src, width, height },
        { room, isAnimated: ANIMATED.test(code), signal: ended.signal }
      ),
      DIAGRAM_LIMIT_MS,
      signal
    );
    return { light: { src: picture, width, height }, alt: 'Image drawn from the SVG code' };
  } finally {
    ended.abort();
    room.remove();
  }
};

type MermaidDrawer = ReturnType<typeof createDiagramDrawer>;

const getDiagramKey = (kind: DiagramKind, code: string) => `${kind}\n${code}`;

const HAS_DIAGRAM = /(?:`{3}|~{3})[^\n]*(?:mermaid|mmd|svg)/i;

/** The code blocks to draw, asked for by the message itself, so each is found as it is shown. */
const findDiagrams = (message: IMessage) => {
  const found: { kind: DiagramKind; code: string }[] = [];
  if (message.role === 'user' || !HAS_DIAGRAM.test(message.content)) return found;
  const drawings: Drawings = {
    getChart: () => undefined,
    getDiagram: (kind, code) => {
      found.push({ kind, code });
      return undefined;
    },
  };
  renderToStaticMarkup(
    <StaticExportContext value={{ drawings }}>
      <Text
        isUser={false}
        messageClassNames=""
        message={message.content}
        sources={message.sources}
        citations={message.citations}
        projectSources={message.projectSearch?.sources}
        projectCitations={message.projectSearch?.citations}
      />
    </StaticExportContext>
  );
  return found;
};

/**
 * Draws the charts and diagrams of a chat for its file, which runs no script. Each is drawn by the
 * app's own code, off screen. One that can't be drawn is left out of the result, and the file then
 * shows its numbers or its code. Rejects only when cancelled.
 */
export const drawFigures = async (
  messages: readonly IMessage[],
  {
    signal,
    onProgress,
  }: { signal: AbortSignal; onProgress?: (done: number, total: number) => void }
): Promise<Drawings> => {
  signal.throwIfAborted();
  const charts = new Map<string, DrawnChart>();
  const diagrams = new Map<string, DrawnDiagram>();
  const work = new Map<string, (stage: Element, drawMermaid: MermaidDrawer) => Promise<void>>();

  for (const message of messages) {
    for (const chart of message.pythonRuns?.flatMap((run) => run.charts ?? []) ?? []) {
      const key = getChartKey(chart);
      work.set(`chart\n${key}`, async (stage) => {
        charts.set(key, await drawChart(chart, stage, signal));
      });
    }
    try {
      for (const { kind, code } of findDiagrams(message)) {
        const key = getDiagramKey(kind, code);
        work.set(key, async (stage, drawMermaid) => {
          diagrams.set(
            key,
            await (kind === 'svg' ? drawSvg(code, stage, signal) : drawMermaid(code))
          );
        });
      }
    } catch {
      // The file shows a message that can't be rendered as plain text.
    }
  }

  onProgress?.(0, work.size);
  if (work.size) {
    const stage = createStage();
    const drawMermaid = createDiagramDrawer(stage, signal);
    const hadRuler = Boolean(document.getElementById(RULER_ID));
    try {
      let done = 0;
      for (const draw of work.values()) {
        await breathe(signal);
        await draw(stage, drawMermaid).catch(() => undefined);
        signal.throwIfAborted();
        done += 1;
        onProgress?.(done, work.size);
      }
    } finally {
      stage.remove();
      if (!hadRuler) document.getElementById(RULER_ID)?.remove();
    }
  }

  return {
    getChart: (chart) => charts.get(getChartKey(chart)),
    getDiagram: (kind, code) => diagrams.get(getDiagramKey(kind, code)),
  };
};

export const DRAWING_CSS = `
.drawn-chart{container-type:inline-size;width:100%}
.drawn-wide,.drawn-narrow{flex-direction:column;gap:.5rem;min-width:0}
.drawn-wide{display:none}
.drawn-narrow{display:flex}
@container (min-width:580px){.drawn-wide{display:flex}.drawn-narrow{display:none}}
.drawn-plot{position:relative;width:100%;margin-inline:auto}
.drawn-wide .drawn-plot{max-width:${WIDTHS.wide}px}
.drawn-narrow .drawn-plot{max-width:380px}
.drawn-picture{display:block;width:100%;height:auto;overflow:visible}
.drawn-near,.drawn-hit{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none}
.drawn-hit{z-index:1}
.drawn-near path,.drawn-hit path{fill:none;outline:none;-webkit-tap-highlight-color:transparent}
.drawn-near path{stroke:transparent;stroke-width:24;pointer-events:stroke}
.drawn-hit path{pointer-events:all}
.drawn-tip{display:none;position:absolute;inset:0;z-index:2;pointer-events:none}
.drawn-tip>div{max-width:min(18rem,100%)!important}
.drawn-hit:focus-within+.drawn-tip,.drawn-near:focus-within+.drawn-hit+.drawn-tip{display:block}
.drawn-plot:has(.drawn-near:hover,.drawn-hit:hover) .drawn-tip{display:none}
.drawn-plot .drawn-hit:hover+.drawn-tip,.drawn-plot .drawn-near:hover+.drawn-hit+.drawn-tip{display:block}
.drawn-toggle{display:inline-flex;align-items:center;min-height:1.75rem;border-radius:.25rem;cursor:pointer}
.drawn-toggle::before{content:"";width:.375rem;height:.375rem;margin:0 .5rem 0 .125rem;border:solid;border-width:0 1.5px 1.5px 0;transform:rotate(-45deg)}
details[open]>.drawn-toggle::before{transform:rotate(45deg)}
.drawn-toggle::-webkit-details-marker{display:none}
.drawn-toggle:focus-visible{outline:2px solid hsl(var(--ring));outline-offset:2px}
.drawn-hide,details[open]>.drawn-toggle>.drawn-show{display:none}
details[open]>.drawn-toggle>.drawn-hide{display:inline}
.drawn-data[open]>.drawn-toggle{margin-bottom:.375rem}
.drawn-code{border-top:1px solid hsl(var(--code-foreground)/.1)}
.drawn-code>.drawn-toggle{padding:.25rem 1rem}
.drawn-on-paper{display:none}
.drawn-diagram{position:relative;padding:1rem}
.drawn-diagram>.full-size{position:static}
.drawn-diagram .full-size-open:focus-visible{outline-offset:-3px}
.drawn-diagram>.full-size{margin-inline:auto}
.drawn-image{position:relative}
.drawn-image img{display:block;max-width:100%;height:auto}
.drawn-diagram.bg-white img{max-height:36rem;width:auto}
.drawn-image .drawn-dark,.drawn-tap,.drawn-start{display:none}
.drawn-hint{container-type:inline-size;text-align:center;font-size:.75rem;line-height:1rem;color:hsl(var(--code-foreground)/.75)}
.bg-white>.drawn-hint{color:#4b5563}
.drawn-hint>p{overflow:hidden;padding-top:clamp(0px,(var(--drawn-width) - 115cqw)*99,.5rem);max-height:clamp(0px,(var(--drawn-width) - 115cqw)*99,1.5rem)}
@media screen and (prefers-color-scheme:dark){.drawn-image .drawn-dark{display:block}.drawn-image .drawn-light{display:none}}
:popover-open .drawn-start{display:block;position:absolute;width:1px;height:1px;scroll-snap-align:center}
.full-size-view:popover-open:has(.drawn-start){animation:drawn-start .1s}
@keyframes drawn-start{from,99%{scroll-snap-type:both mandatory}to{scroll-snap-type:none}}
@media (pointer:coarse){.drawn-tap{display:inline}.drawn-click{display:none}.drawn-toggle{min-height:2.75rem}}
@media print{
p:has(+.export-code){break-after:avoid}
.drawn-wide{display:flex!important}
.drawn-narrow,.drawn-near,.drawn-hit,.drawn-tip,.drawn-toggle,.drawn-long,.drawn-code,.drawn-hint{display:none!important}
.drawn-on-paper{display:block}
.drawn-chart,.drawn-diagram,figure:has(>.drawn-long){break-inside:avoid}
.drawn-image img{width:auto;max-height:20cm!important}
}
`;
