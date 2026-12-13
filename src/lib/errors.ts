/** Mirrors `AppError` in `src-tauri/src/error.rs`. */
export type ErrorKind =
  'notFound' | 'invalidInput' | 'io' | 'decode' | 'metadata' | 'store' | 'internal';

export interface AppError {
  kind: ErrorKind;
  message: string;
}

export function isAppError(e: unknown): e is AppError {
  return (
    typeof e === 'object' &&
    e !== null &&
    typeof (e as AppError).kind === 'string' &&
    typeof (e as AppError).message === 'string'
  );
}

/**
 * A human-readable message for anything thrown or rejected: a structured
 * backend `AppError`, a plain string (Tauri plugin errors), or an `Error`.
 */
export function errorMessage(e: unknown): string {
  if (isAppError(e)) return e.message;
  if (typeof e === 'string') return e;
  if (e instanceof Error) return e.message;
  try {
    return JSON.stringify(e) ?? String(e);
  } catch {
    return String(e);
  }
}

/** "Could not play X: file does not exist" (context omitted when empty). */
export function describeError(context: string, e: unknown): string {
  const msg = errorMessage(e);
  return context ? `${context}: ${msg}` : msg;
}
