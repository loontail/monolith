<script lang="ts">
  // DEV ONLY (W3-13 phase A2). Paths the chat mentions as links (W3-06b builds the real ones):
  // a tool row's target and an inline code span that look like a path become links; hover
  // shows what a click does; a click opens a preview tab (scene.svelte.ts openPath), at the
  // line the chat changed or the `:line` the text names. The mock marks the real chat's DOM
  // from outside, which phase B never does: the rows render their own links there.
  import { onMount } from 'svelte';
  import { FILES, GIT_CHANGES } from './fixtures';
  import { openPath } from './scene.svelte';

  const PATH = /^(?:[\w.-]+[\\/])*[\w.-]+\.(?:rs|ts|svelte|md|toml|json|mjs|js)(?::\d+)?$/u;
  /** The project's files the mock knows (phase B: the chat's cwd, then the files it touched). */
  const KNOWN = [...Object.values(FILES).map((f) => f.path), ...GIT_CHANGES.map((c) => `${c.dir}/${c.name}`)];
  let hover = $state<{
    x: number;
    y: number;
    path: string;
    resolved: string | null;
    line: number | null;
  } | null>(null);

  function parse(text: string): { path: string; resolved: string | null; line: number | null } {
    const m = /^(.*?)(?::(\d+))?$/u.exec(text);
    const path = (m?.[1] ?? text).replaceAll('\\', '/');
    // A path relative to somewhere else ("src/session.rs") resolves when exactly one known
    // file ends with it.
    const hits = [...new Set(KNOWN.filter((k) => k === path || k.endsWith(`/${path}`)))];
    return {
      path,
      resolved: hits.length === 1 ? (hits[0] ?? null) : null,
      line: m?.[2] ? Number(m[2]) : null,
    };
  }

  onMount(() => {
    const mark = () => {
      for (const el of document.querySelectorAll<HTMLElement>(
        '[data-tool-row] > button code, code.md-inline',
      )) {
        if (el.dataset.idePath) continue;
        const text = el.textContent?.trim() ?? '';
        if (PATH.test(text)) el.dataset.idePath = text;
      }
    };
    mark();
    const timer = setInterval(mark, 250);
    const over = (event: MouseEvent) => {
      const el = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-ide-path]');
      if (!el?.dataset.idePath) {
        hover = null;
        return;
      }
      const rect = el.getBoundingClientRect();
      hover = {
        x: Math.min(rect.left, window.innerWidth - 340),
        y: rect.bottom + 6,
        ...parse(el.dataset.idePath),
      };
    };
    const click = (event: MouseEvent) => {
      const el = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-ide-path]');
      if (!el?.dataset.idePath) return;
      event.preventDefault();
      event.stopPropagation();
      const { path, resolved, line } = parse(el.dataset.idePath);
      hover = null;
      // An Edit row opens at the first line the chat changed (21 in the fixture).
      openPath(resolved ?? path, line ?? 21);
    };
    document.addEventListener('mouseover', over);
    document.addEventListener('click', click, true);
    return () => {
      clearInterval(timer);
      document.removeEventListener('mouseover', over);
      document.removeEventListener('click', click, true);
    };
  });
</script>

{#if hover}
  <div
    class="pointer-events-none fixed z-50 w-[320px] rounded-lg border border-border-strong bg-popover px-3 py-2.5 text-[12px] leading-5 shadow-popover"
    style:left="{hover.x}px"
    style:top="{hover.y}px"
    role="tooltip"
  >
    <p class="truncate font-mono text-[11.5px] text-foreground">
      {hover.resolved ?? hover.path}{hover.line ? `:${hover.line}` : ''}
    </p>
    {#if hover.resolved && hover.resolved !== hover.path}
      <p class="text-[11.5px] text-faint">the only file of this project ending in {hover.path}</p>
    {/if}
    <p class="mt-1 text-muted-foreground">
      <span class="text-body">Click</span> opens it in a tab, at the change
    </p>
    <p class="text-muted-foreground"><span class="text-body">Ctrl+click</span> keeps the tab open</p>
    <p class="text-faint">Right-click: show in Files, copy path, attach to the message</p>
  </div>
{/if}

<style>
  :global([data-ide-path]) {
    text-decoration: underline;
    text-decoration-color: color-mix(in srgb, var(--foreground) 30%, transparent);
    text-underline-offset: 3px;
  }
  :global([data-ide-path]:hover) {
    color: var(--foreground);
    text-decoration-color: var(--foreground);
  }
</style>
