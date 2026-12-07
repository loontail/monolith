// Work that follows a click but is not its answer waits until the click's answer is on screen: the
// press, the chosen row, the tab. A view that costs a hundred milliseconds to make (a chat, New chat)
// then comes a frame after the click, instead of holding that frame back.

/** A window that draws no frames (hidden, minimised) still runs what waits, this much later, ms. */
const LATEST_MS = 100;

/**
 * Runs `then` once the frame drawn after now is on screen: from the next animation frame, a task
 * later (the engine paints between the two). Returns the cancel.
 */
export function afterPaint(then: () => void): () => void {
  let done = false;
  let task: ReturnType<typeof setTimeout> | undefined;
  const frames = typeof requestAnimationFrame === 'function';
  const finish = (): void => {
    if (done) return;
    done = true;
    stop();
    then();
  };
  const frame = frames ? requestAnimationFrame(() => (task = setTimeout(finish, 0))) : 0;
  // Without frames to wait for (a hidden window, a test without them) it runs anyway.
  const late = setTimeout(finish, frames ? LATEST_MS : 0);
  function stop(): void {
    if (frames) cancelAnimationFrame(frame);
    clearTimeout(task);
    clearTimeout(late);
  }
  return () => {
    done = true;
    stop();
  };
}
