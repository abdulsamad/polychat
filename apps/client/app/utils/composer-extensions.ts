import { markInputRule, type InputRuleMatch } from '@tiptap/core';
import { Fragment, Slice, type ResolvedPos } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import StarterKit from '@tiptap/starter-kit';

/**
 * Bold and italic as Markdown has them: stars right at the words. So "2 * 3 * 4" stays a sum, and
 * underscores, which TipTap takes too, stay part of names such as `__init__`. A bracket or quote can
 * come before them, as the bubble allows (`user-formatting.ts`).
 */
const starPatterns: Record<string, RegExp> = {
  bold: /(?:^|[\s([{"'])(\*\*([^\s*](?:[^*]*[^\s*])?)\*\*)$/,
  italic: /(?:^|[\s([{"'])(\*([^\s*](?:[^*]*[^\s*])?)\*)$/,
};

/** What typing sets a mark on. Without the character before it, which the editor would remove. */
export const findStars = (name: string, text: string): InputRuleMatch | null => {
  const match = starPatterns[name]?.exec(text);
  if (!match) return null;
  const [whole, marked, inner] = match;
  const index = match.index + whole.length - marked.length;
  return { index, text: marked, replaceWith: inner };
};

/** What the message box can hold, pasted or by a keyboard shortcut too. */
export const composerKit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((extension) => {
      const { name } = extension;
      return name in starPatterns && extension.type === 'mark'
        ? extension.extend({
            addInputRules() {
              const find = (text: string) => findStars(name, text);
              return [markInputRule({ find, type: this.editor.schema.marks[name] })];
            },
          })
        : extension;
    });
  },
}).configure({
  undoRedo: false,
  heading: { levels: [1, 2, 3, 4, 5, 6], HTMLAttributes: { class: 'heading' } },
  paragraph: { HTMLAttributes: { class: 'paragraph' } },
});

export const composerRules = {
  // Only these change as they are typed. Lists, headings, quotes and code fences stay the text they
  // are and are sent so: Enter sends the message, so there would be no way to a second item.
  enableInputRules: ['bold', 'italic', 'strike', 'code'],
  // Pasted text stays as it is, or Python's `__name__` would turn bold. Only links are found in it.
  enablePasteRules: ['link'],
};

/** Pasted text line by line. The editor's own way drops empty lines. */
export const parsePastedText = (
  text: string,
  $context: ResolvedPos,
  _isPlain: boolean,
  { state: { schema } }: EditorView
) => {
  const marks = $context.marks();
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return Slice.maxOpen(
    Fragment.from(
      lines.map((line) =>
        schema.nodes.paragraph.create(null, line ? schema.text(line, marks) : null)
      )
    )
  );
};
