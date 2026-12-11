<script lang="ts">
  // A path in a chat: plain text until the core found it in the chat's roots
  // (batched with the other paths on screen), then a link. A click opens its file in its tab at its
  // line, a middle click opens it without switching, a right click (or Shift+F10) opens the path
  // menu. A path outside the roots, a share and a missing file never become links. `cut`: it stands
  // on a line of its own room (a card's header), cut with its ellipsis against its words, at its end
  // or (`'start'`, a path whose file name stays whole) at its start.
  import { CutText, Pressable, Tip } from '@monolith/design-system';
  import { chatPaths, clickOptions } from './paths';
  import { resolvedPath } from './resolved.svelte';

  let {
    path,
    line = null,
    text,
    find = null,
    cut = false,
    class: klass = '',
  }: {
    path: string;
    line?: number | null;
    text?: string;
    find?: string | null;
    cut?: boolean | 'start';
    class?: string;
  } = $props();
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
{#if found && !found.isDir}<Tip text={`${found.display}${line ? `:${line}` : ''}`}>
    {#snippet children({ props })}<Pressable
        {...props}
        class="path-link p-0 text-left {cut ? 'block max-w-full min-w-0' : 'inline wrap-anywhere'} {klass}"
        data-path-link="resolved"
        onclick={open}
        onauxclick={(e: MouseEvent) => {
          if (e.button === 1) open(e);
        }}
        oncontextmenu={menu}
        onkeydown={(e: KeyboardEvent) => {
          if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') menu(e);
        }}
      >
        {#if cut}<CutText text={shown} at={cut === 'start' ? 'start' : 'end'} />{:else}{shown}{/if}
      </Pressable>{/snippet}
  </Tip>{:else if cut}<CutText
    text={shown}
    at={cut === 'start' ? 'start' : 'end'}
    class={klass}
    data-path-text={found === undefined ? 'pending' : 'none'}
    oncontextmenu={paths ? menu : undefined}
  />{:else}<span
    class={klass}
    data-path-text={found === undefined ? 'pending' : 'none'}
    oncontextmenu={paths ? menu : undefined}
  >
    {shown}
  </span>{/if}
