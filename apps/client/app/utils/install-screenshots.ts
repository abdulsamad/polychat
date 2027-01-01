const LABELS = {
  home: 'Start a chat with a free model or your own key',
  poster: 'Make pictures from a short description',
  chart: 'Turn a data file into a chart and an answer',
  sketch: 'Turn a sketch into a working page',
  sources: 'Get answers with links to their sources',
  compare: 'Ask several models the same question, side by side',
};

const screenshot = (form_factor: 'narrow' | 'wide', sizes: string, name: keyof typeof LABELS) => ({
  src: `/install/${form_factor}-${name}.webp`,
  sizes,
  type: 'image/webp',
  form_factor,
  label: LABELS[name],
});

/**
 * What the browser's install dialog shows. Chrome on Android takes the first few of the whole list,
 * so the phone's come first, and it leaves out pictures of another shape than the first.
 */
export const installScreenshots = [
  ...(['home', 'poster', 'chart', 'sketch', 'sources'] as const).map((name) =>
    screenshot('narrow', '1170x2532', name)
  ),
  ...(['home', 'poster', 'chart', 'sketch', 'compare'] as const).map((name) =>
    screenshot('wide', '2560x1600', name)
  ),
];
