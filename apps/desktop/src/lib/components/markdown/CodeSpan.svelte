<script lang="ts">
  // An inline code span. Inside a chat, one that names a file is a link (W3-13 phase B,
  // docs/design/ide-layout.md §7): hovering asks the core where it is; a click opens it in a
  // preview tab, Ctrl+click keeps the tab, a middle click opens it without switching. Spans
  // that only look like files (nothing in the chat's folders) stay plain on click, with a note.
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { notices } from '$lib/stores';
  import { pathCandidate, type Resolved } from '$lib/workspace/links';
  import { chatPaths } from '../chat/paths';

  let { text }: { text: string } = $props();
  const t = i18n.t;
  const paths = chatPaths();

  let candidate = $derived(paths ? pathCandidate(text) : null);
  let found = $state<Resolved | null | undefined>(undefined);

  async function resolve(): Promise<Resolved | null> {
    if (!paths || !candidate) return null;
    if (found) return found;
    found = await paths.resolve(candidate.path);
    return found;
  }

  async function open(event: MouseEvent): Promise<void> {
    if (!paths || !candidate) return;
    const keep = event.ctrlKey || event.metaKey;
    const background = event.button === 1;
    const resolved = await resolve();
    if (resolved) paths.open(resolved, candidate.line, { keep, background });
    else notices.push('info', t('layout.link.missing', { path: candidate.path }));
  }
</script>

<!-- prettier-ignore -->
{#if candidate}<Tooltip.Root><Tooltip.Trigger>{#snippet child({ props })}<button type="button" {...props} class="md-inline md-path" data-path-link onpointerenter={() => void resolve()} onfocus={() => void resolve()} onclick={(e) => void open(e)} onauxclick={(e) => { if (e.button === 1) { e.preventDefault(); void open(e); } }}>{text}</button>{/snippet}</Tooltip.Trigger><Tooltip.Content side="bottom" class="max-w-[360px] flex-col items-start gap-0.5"><span class="font-mono text-[11.5px] text-foreground">{found ? found.display : candidate.path}{candidate.line ? `:${candidate.line}` : ''}</span>{#if found === null}<span class="text-faint">{t('layout.link.unresolved')}</span>{:else}<span><span class="text-foreground">{t('layout.link.click')}</span> {t('layout.link.open')} · <span class="text-foreground">{t('layout.link.keep')}</span> {t('layout.link.keepHint')}</span>{/if}</Tooltip.Content></Tooltip.Root>{:else}<code class="md-inline">{text}</code>{/if}
