/**
 * Electron wraps errors thrown by ipcMain handlers as
 * "Error invoking remote method '<channel>': <Name>: <message>".
 * Returns just the handler's message, or `fallback` when there is none.
 */
export function getIpcErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const match = raw.match(/^Error invoking remote method '[^']*': (?:[A-Za-z]*Error: )?([\s\S]*)$/);
  const message = (match ? match[1] : raw).trim();
  return message || fallback;
}
