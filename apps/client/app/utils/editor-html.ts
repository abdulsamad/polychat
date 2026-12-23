/** Text made safe to place in the composer's HTML. */
export const escapeHtml = (text: string) =>
  text.replace(
    /[&<>'"]|`/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        "'": '&#39;',
        '"': '&quot;',
        '`': '&#96;',
      })[character] || character
  );

/** Plain text as composer paragraphs, one per line; an empty line stays an empty paragraph. */
export const textToEditorHtml = (text: string) =>
  text
    .split('\n')
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('');

export const appendToDraft = (draft: string, html: string) =>
  draft.trim() && draft !== '<p></p>' ? `${draft}<p></p>${html}` : html;
