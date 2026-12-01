/**
 * Where a tapped notification takes the person. The API puts an app-relative
 * path in the payload (`data.path`, see apps/api/.../providers/push.ts).
 */

/** An in-app path ("/jobs/<id>"), never a URL or a protocol-relative "//host". */
export function safeAppPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 300) return null;
  return /^\/(?![/\\])[A-Za-z0-9/_.~?=&%-]*$/.test(value) ? value : null;
}

/** The path a notification carries (iPhone: top level of the payload; Android: the data map). */
export function notificationPath(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  return safeAppPath((data as Record<string, unknown>).path);
}
