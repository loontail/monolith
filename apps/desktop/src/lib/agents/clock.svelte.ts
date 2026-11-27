// The clock of a view that shows how long something runs: it ticks every second while the caller
// says it runs and the window is seen (a hidden window does not need the time, ADR 0009).

/** The time now, ticking while `on()` holds. Called while a component is set up. */
export function ticking(on: () => boolean): { readonly now: number } {
  let now = $state(Date.now());
  $effect(() => {
    if (!on()) return;
    now = Date.now();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') now = Date.now();
    }, 1000);
    return () => clearInterval(timer);
  });
  return {
    get now() {
      return now;
    },
  };
}
