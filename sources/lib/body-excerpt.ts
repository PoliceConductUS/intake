/** A response body for an error message, cut to its first 200 characters. */
export function bodyExcerpt(body: unknown): string {
  const text = typeof body === "string" ? body : String(JSON.stringify(body));
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}
