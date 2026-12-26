/*
 * What Arrow, which pandas and Polars write Parquet with, notes beside a table: time zones, lengths
 * of time and categories, none of which Parquet has a type for. It is an Arrow schema, a FlatBuffer.
 */
export interface ArrowField {
  type: 'timestamp' | 'duration' | 'other';
  unit?: 's' | 'ms' | 'us' | 'ns';
  zone?: string;
  isCategory: boolean;
}

const units = ['s', 'ms', 'us', 'ns'] as const;
const TIMESTAMP = 10;
const DURATION = 18;
const MAX_FIELDS = 100_000;

/** By column name. Empty if there is none, or it can't be read. */
export const readArrowSchema = (base64?: string): Map<string, ArrowField> => {
  const fields = new Map<string, ArrowField>();
  if (!base64) return fields;
  try {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    const follow = (at: number) => at + view.getUint32(at, true);
    /** Where a table keeps a field, or 0 when it is left out. */
    const find = (table: number, field: number) => {
      const list = table - view.getInt32(table, true);
      const slot = 4 + field * 2;
      const offset = slot < view.getUint16(list, true) ? view.getUint16(list + slot, true) : 0;
      return offset && table + offset;
    };
    const readText = (at: number) =>
      new TextDecoder().decode(bytes.subarray(at + 4, at + 4 + view.getUint32(at, true)));
    // Older writers leave out the first mark.
    const message = follow(view.getUint32(0, true) === 0xffffffff ? 8 : 4);
    const schema = follow(find(message, 2));
    const list = follow(find(schema, 1));
    const count = Math.min(view.getUint32(list, true), MAX_FIELDS);
    for (let at = 0; at < count; at += 1) {
      const field = follow(list + 4 + at * 4);
      const name = find(field, 0);
      const kind = find(field, 2) && view.getUint8(find(field, 2));
      const details = find(field, 3) && follow(find(field, 3));
      const unit = details && find(details, 0);
      const zone = details && kind === TIMESTAMP ? find(details, 1) : 0;
      if (!name) continue;
      fields.set(readText(follow(name)), {
        type: kind === TIMESTAMP ? 'timestamp' : kind === DURATION ? 'duration' : 'other',
        // Left out when it is the default, which is not the same for both.
        unit: unit ? units[view.getInt16(unit, true)] : kind === DURATION ? 'ms' : 's',
        zone: zone ? readText(follow(zone)) : undefined,
        isCategory: Boolean(find(field, 4)),
      });
    }
  } catch {
    // The file can be read without it.
  }
  return fields;
};
