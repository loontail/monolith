<script lang="ts">
  // An inline code span. Inside a chat, one that names a file is a link (W3-13 phase B,
  // docs/design/ide-layout.md §7): a click opens it in a preview tab, Ctrl+click keeps the
  // tab, a middle click opens it without switching. W3-06b: the span asks the core where
  // the file is as soon as it shows (batched with the rest of the screen) and becomes a
  // link only once it is found in the chat's roots; a path outside them, a share or a
  // missing file stays code. A right click opens the path menu.
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { pathCandidate } from '$lib/workspace/links';
  import { chatPaths, clickOptions } from '../chat/paths';
  import { resolvedPath } from '../chat/resolved.svelte';

  let { text }: { text: string } = $props();
  const t = i18n.t;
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
    paths.menu(event, { path: candidate.path, line: candidate.line, resolved: found ?? null });
  }
</script>

<!-- prettier-ignore -->
{#if candidate && link}<Tooltip.Root><Tooltip.Trigger>{#snippet child({ props })}<button type="button" {...props} class="md-inline md-path" data-path-link onclick={(e) => open(e)} onauxclick={(e) => { if (e.button === 1) { e.preventDefault(); open(e); } }} oncontextmenu={menu} onkeydown={(e) => { if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') menu(e); }}>{text}</button>{/snippet}</Tooltip.Trigger><Tooltip.Content side="bottom" class="max-w-[360px] flex-col items-start gap-0.5"><span class="font-mono text-[11.5px] text-foreground">{link.display}{candidate.line ? `:${candidate.line}` : ''}</span><span><span class="text-foreground">{t('layout.link.click')}</span> {t('layout.link.open')} · <span class="text-foreground">{t('layout.link.keep')}</span> {t('layout.link.keepHint')}</span></Tooltip.Content></Tooltip.Root>{:else if candidate}<code class="md-inline" data-path-candidate={found === undefined ? 'pending' : 'none'} oncontextmenu={menu}>{text}</code>{:else}<code class="md-inline">{text}</code>{/if}
