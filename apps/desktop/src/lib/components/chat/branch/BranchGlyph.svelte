<script lang="ts">
  // A branch in the sidebar (W3-12; chat row slot `glyphs`, profiles.md 3.7): the fork glyph,
  // with "Branched from “<parent>”" as its tooltip and accessible text. Reads only.
  import GitFork from '@lucide/svelte/icons/git-fork';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ChatRowProps } from '../../sidebar/slots';

  let { item }: ChatRowProps = $props();
  const t = i18n.t;
  let fork = $derived(item.session.fork ?? null);
  let label = $derived(fork?.kind === 'branch' ? t('branch.glyph', { title: fork.parentTitle }) : '');
</script>

{#if label}
  <span class="flex shrink-0" title={label} data-branch-glyph>
    <GitFork class="size-3 text-muted-foreground" aria-hidden="true" />
    <span class="sr-only">{label}</span>
  </span>
{/if}
