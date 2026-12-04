// The glass: opaque islands on the window's frame, each with a rim lit along its top and a soft
// shadow on the frame, the tab on screen the same, the frame's words a step stronger, menus and the
// floating panel the in-app acrylic (styles/tokens.css, theme.css). It is always drawn but under
// forced colours, where the system's own colours rule: `data-glass` on the root element.
// Under the window lies the system's material (Mica on Windows 11, the side bar's material on
// macOS; src-tauri/src/look.rs puts it there and says so on the root element, `data-material`). The
// frame lets it through, its tone not quite covering it, while the window is the active one and the
// system lets windows be transparent: `data-see-through` on the root element. Otherwise the frame is
// its tone, opaque: in an inactive window (Windows turns Mica into a solid grey of its own then,
// macOS dims its material), where the system asks for less transparency (Windows' "Transparency
// effects", which the page reads as `prefers-reduced-transparency`; macOS's "Reduce transparency",
// which WebKit does not give the page, so look.rs reads it: `data-reduce-transparency` at the start,
// `transparency-changed` later), where there is no material (Windows 10), and under forced colours.
// The rest of the glass stays as it is then, but under forced colours. Nothing else decides either
// (AppShell follows them from the start).

import { events } from '$lib/ipc/bindings';

/** What decides what of the glass is drawn. */
export interface GlassFacts {
  /** The system's material is under the window. */
  material: boolean;
  /** The system asks for less transparency. */
  reduced: boolean;
  /** Forced colours: the system's own colours, no tones of the app's. */
  forced: boolean;
  /** The window is the active one: the user is in it, its document or a page of the browser pane. */
  active: boolean;
}

/** What of the glass is drawn. */
export interface GlassLook {
  /** The glass's look: the islands' rims and shadows, the frame's words, the acrylic. */
  glass: boolean;
  /** The frame lets the system's material through; it is opaque in its tone otherwise. */
  seeThrough: boolean;
}

export function glassLook(facts: GlassFacts): GlassLook {
  const glass = !facts.forced;
  return { glass, seeThrough: glass && facts.material && facts.active && !facts.reduced };
}

/** What the page listens to: the system's media features, the window's focus, the core's word. */
export interface GlassSources {
  /** `matchMedia`, or none outside a browser. */
  media?: ((query: string) => MediaQueryList) | null;
  /** Whether a page of the browser pane has the keyboard: the window is active then too (`update`). */
  engine?: () => boolean;
  /** macOS's "Reduce transparency" changed (look.rs); returns how to stop listening. */
  listen?: (on: (reduced: boolean) => void) => Promise<() => void>;
}

/**
 * What the core said of the system's "Reduce transparency" (macOS: `data-reduce-transparency`, "true"
 * or "false"), which wins over the media feature WebKit lacks; `null` where it said nothing.
 */
export function toldReduced(root: HTMLElement): boolean | null {
  const told = root.dataset.reduceTransparency;
  return told === 'true' ? true : told === 'false' ? false : null;
}

const listenCore: NonNullable<GlassSources['listen']> = (on) =>
  events.transparencyChanged.listen((event) => on(event.payload.reduced));

/** A root element the glass is kept on. */
export interface GlassFollow {
  /** Looks again: what `engine` answers changed. */
  update(): void;
  /** Stops, and takes the glass and the see-through frame away. */
  stop(): void;
}

/**
 * Keeps `data-glass` and `data-see-through` on `root` as they are due, from the facts on it
 * (`data-material`, `data-reduce-transparency`) and what changes them.
 */
export function followGlass(root: HTMLElement, sources: GlassSources = {}): GlassFollow {
  const media =
    sources.media === undefined
      ? typeof window === 'undefined' || typeof window.matchMedia !== 'function'
        ? null
        : window.matchMedia.bind(window)
      : sources.media;
  const engine = sources.engine ?? (() => false);
  const reducedQuery = media?.('(prefers-reduced-transparency: reduce)') ?? null;
  const forcedQuery = media?.('(forced-colors: active)') ?? null;
  let document_ = typeof document === 'undefined' ? true : document.hasFocus();

  const facts = (): GlassFacts => ({
    material: 'material' in root.dataset,
    reduced: toldReduced(root) ?? reducedQuery?.matches ?? false,
    forced: forcedQuery?.matches ?? false,
    active: document_ || engine(),
  });
  const apply = () => {
    const look = glassLook(facts());
    root.toggleAttribute('data-glass', look.glass);
    root.toggleAttribute('data-see-through', look.seeThrough);
  };

  // A blur also comes when the keys go into a frame of the page (a viewer): the document still has
  // the focus then, which only shows once the blur is over.
  let later: ReturnType<typeof setTimeout> | undefined;
  const onFocus = () => {
    document_ = true;
    apply();
  };
  const onBlur = () => {
    clearTimeout(later);
    later = setTimeout(() => {
      document_ = document.hasFocus();
      apply();
    }, 0);
  };
  window.addEventListener('focus', onFocus);
  window.addEventListener('blur', onBlur);
  reducedQuery?.addEventListener('change', apply);
  forcedQuery?.addEventListener('change', apply);

  let stopped = false;
  let unlisten: (() => void) | null = null;
  const listen = sources.listen ?? listenCore;
  try {
    listen((reduced) => {
      root.dataset.reduceTransparency = String(reduced);
      apply();
    })
      .then((stop) => (stopped ? stop() : (unlisten = stop)))
      .catch(() => {
        // Outside the app (a browser, a test): nothing tells.
      });
  } catch {
    // The same, where listening throws at once.
  }
  apply();

  return {
    update: apply,
    stop() {
      stopped = true;
      clearTimeout(later);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      reducedQuery?.removeEventListener('change', apply);
      forcedQuery?.removeEventListener('change', apply);
      unlisten?.();
      root.removeAttribute('data-glass');
      root.removeAttribute('data-see-through');
    },
  };
}
