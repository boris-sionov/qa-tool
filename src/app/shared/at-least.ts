/** Runs `fn` and resolves no sooner than `ms`, so a button's spinner is seen even when the action is instant. */
export async function atLeast<T>(fn: () => T | Promise<T>, ms = 600): Promise<T> {
    const [result] = await Promise.all([Promise.resolve().then(fn), new Promise(r => setTimeout(r, ms))]);
    return result as T;
}
