const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export function decodeChatCursor(value: string): { at: string; id: string } | null {
  // Exact UTC timestamp from PostgreSQL (microseconds), then the text ID.
  // The cursor is a sort boundary, never an authorization credential.
  const separator = value.indexOf("|");
  const at = value.slice(0, separator);
  const id = value.slice(separator + 1);
  const milliseconds = at.slice(0, 23) + "Z";
  const parsed = new Date(milliseconds);
  if (!timestamp.test(at) || !Number.isFinite(parsed.valueOf()) || parsed.toISOString() !== milliseconds ||
      !id || id.length > 255 || id.includes("\0")) return null;
  return { at, id };
}
