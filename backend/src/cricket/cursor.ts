// Both HTTP and WebSocket replay use the same exclusive PostgreSQL Int cursor.
export function parseSince(value: unknown = "0"): number | null {
  if (typeof value !== "string" || !/^\d+$/.test(value) || Number(value) > 2147483647) return null;
  return Number(value);
}
