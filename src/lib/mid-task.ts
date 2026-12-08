// Moments the app must not restart under the person (an OTA reload): screens
// register while they hold one, e.g. the recipe's "modo cocina".

const holds = new Map<symbol, string>();

/** Mark a task in progress. Returns the release function (call it in the effect's cleanup). */
export function holdMidTask(reason: string): () => void {
  const id = Symbol(reason);
  holds.set(id, reason);
  return () => {
    holds.delete(id);
  };
}

/** True while any screen holds a task. */
export function isMidTask(): boolean {
  return holds.size > 0;
}
