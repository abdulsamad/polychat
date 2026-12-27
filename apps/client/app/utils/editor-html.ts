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

export const isEmptyDraft = (draft: string) => !draft.trim() || draft === '<p></p>';

export const appendToDraft = (draft: string, html: string) =>
  isEmptyDraft(draft) ? html : `${draft}<p></p>${html}`;

/** A message that couldn't be sent, before what was typed since. */
export const putBackDraft = (sent: string, draft: string) =>
  isEmptyDraft(draft) ? sent : appendToDraft(sent, draft);
