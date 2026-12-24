/**
 * Quotes text cells and neutralizes leading formula characters, so a prompt such as
 * "=HYPERLINK(...)" stays text when the file is opened in a spreadsheet.
 */
export const csvCell = (value: string | number | boolean | null | undefined) => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return String(value);
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${text.replace(/"/g, '""')}"`;
};
