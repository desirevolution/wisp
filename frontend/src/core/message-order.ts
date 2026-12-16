type Ordered = { id: string; timestamp: number };
// SQLite BINARY compares UTF-8 bytes. Unicode scalar order gives the same
// result for valid strings, including non-BMP IDs where UTF-16 differs.
export function compareMessages(a: Ordered, b: Ordered) {
  const delta = a.timestamp - b.timestamp;
  if (delta || a.id === b.id) return delta;
  let i = 0;
  while (i < a.id.length && i < b.id.length) {
    const x = a.id.codePointAt(i) ?? 0;
    const y = b.id.codePointAt(i) ?? 0;
    if (x !== y) return x - y;
    i += x > 65535 ? 2 : 1;
  }
  return a.id.length - b.id.length;
}
