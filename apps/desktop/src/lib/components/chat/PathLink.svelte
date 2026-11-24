<script lang="ts">
  // A path in a chat (W3-06b; ide §8.2): plain text until the core found it in the chat's
  // roots (batched with the other paths on screen), then a link. A click opens a preview
  // tab at its line, Ctrl+click keeps the tab, a middle click opens it without switching,
  // a right click (or Shift+F10) opens the path menu. A path outside the roots, a share and
  // a missing file never become links.
  import { chatPaths, clickOptions } from './paths';
  import { resolvedPath } from './resolved.svelte';
  import { i18n } from '$lib/i18n/index.svelte';

  let {
    path,
    line = null,
    text,
    find = null,
    class: klass = '',
  }: { path: string; line?: number | null; text?: string; find?: string | null; class?: string } = $props();
  const t = i18n.t;
  const paths = chatPaths();

  const where = resolvedPath(paths, () => path);
  let found = $derived(where.value);

  let shown = $derived(text ?? (line ? `${path}:${line}` : path));

  function open(event: MouseEvent): void {
    if (!paths || !found || found.isDir) return;
    event.preventDefault();
    event.stopPropagation();
    paths.open(found, line, { ...clickOptions(event), find });
  }

  function menu(event: MouseEvent | KeyboardEvent): void {
    if (!paths) return;
    event.preventDefault();
    event.stopPropagation();
    paths.menu(event, { path, line, resolved: found ?? null });
  }
</script>

<!-- prettier-ignore -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
{#if found && !found.isDir}<button
    type="button"
    class="path-link inline p-0 text-left font-[inherit] [overflow-wrap:anywhere] {klass}"
    title={t('paths.hover', { path: `${found.display}${line ? `:${line}` : ''}` })}
    data-path-link="resolved"
    onclick={open}
    onauxclick={(e) => {
      if (e.button === 1) open(e);
    }}
    oncontextmenu={menu}
    onkeydown={(e) => {
      if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') menu(e);
    }}
  >
    {shown}
  </button>{:else}<span
    class={klass}
    data-path-text={found === undefined ? 'pending' : 'none'}
    oncontextmenu={paths ? menu : undefined}
  >
    {shown}
  </span>{/if}
