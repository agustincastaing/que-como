// Best-effort work (a cache write, cancelling a notification, a share sheet)
// has nothing to tell the person when it fails, but a failure that nobody sees
// hides real bugs: in development it shows up in the console.

/** A `.catch` handler: swallows the error, and warns about it in development. */
export function warnInDev(what: string) {
  return (e: unknown) => {
    if (__DEV__) console.warn(`[que-como] ${what}:`, e instanceof Error ? e.message : e);
  };
}
