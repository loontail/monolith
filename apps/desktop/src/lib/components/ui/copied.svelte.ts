// "Copied": the clipboard took the text, shown for a moment.

const SHOWN_MS = 1200;

export interface Copied {
  /** The text was copied a moment ago. */
  readonly on: boolean;
  write(text: string): Promise<void>;
  /** The caller copied it. */
  show(): void;
}

/** For one copy button; the component that calls it owns the timer. */
export function copied(): Copied {
  let on = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  $effect(() => () => clearTimeout(timer));

  function show() {
    on = true;
    clearTimeout(timer);
    timer = setTimeout(() => (on = false), SHOWN_MS);
  }

  return {
    get on() {
      return on;
    },
    async write(text) {
      try {
        await navigator.clipboard.writeText(text);
        show();
      } catch {
        // The clipboard is another program's for now: the button says nothing it did not do.
      }
    },
    show,
  };
}
