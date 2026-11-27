<script lang="ts">
  // An inline code span. Inside a chat, one that names a file is a link (W3-13 phase B): a click opens
  // it in a preview tab, Ctrl+click keeps the tab, a middle click opens it without switching. The span
  // asks the core where the file is as soon as it shows (batched with the rest of the screen) and
  // becomes a link only once it is found in the chat's roots; a path outside them, a share or a
  // missing file stays code. A right click opens the path menu.
  import { CodeText, Pressable, Tip } from '$lib/components/ui';
  import { pathCandidate } from '$lib/workspace/links';
  import { chatPaths, clickOptions } from '../chat/paths';
  import { resolvedPath } from '../chat/resolved.svelte';

  let { text }: { text: string } = $props();
  const paths = chatPaths();

  let candidate = $derived(paths ? pathCandidate(text) : null);
  const where = resolvedPath(paths, () => candidate?.path ?? null);
  let found = $derived(where.value);

  let link = $derived(found && !found.isDir ? found : null);

  function open(event: MouseEvent): void {
    if (!paths || !candidate || !link) return;
    event.preventDefault();
    paths.open(link, candidate.line, clickOptions(event));
  }

  function menu(event: MouseEvent | KeyboardEvent): void {
    if (!paths || !candidate) return;
    event.preventDefault();
    event.stopPropagation();
    paths.menu(event, { path: candidate.path, line: candidate.line, resolved: found ?? null });
  }
</script>

<!-- prettier-ignore -->
{#if candidate && link}<Tip text={`${link.display}${candidate.line ? `:${candidate.line}` : ''}`}>{#snippet children({ props })}<Pressable {...props} class="md-path inline p-0 text-left" data-path-link onclick={open} onauxclick={(e: MouseEvent) => { if (e.button === 1) { e.preventDefault(); open(e); } }} oncontextmenu={menu} onkeydown={(e: KeyboardEvent) => { if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') menu(e); }}><CodeText>{text}</CodeText></Pressable>{/snippet}</Tip>{:else if candidate}<CodeText data-path-candidate={found === undefined ? 'pending' : 'none'} oncontextmenu={menu}>{text}</CodeText>{:else}<CodeText>{text}</CodeText>{/if}
