<script lang="ts">
  // Claude's text: full-width markdown with a soft caret while the block streams. The item
  // parses its own blocks (complete ones once), so a frame only touches the growing tail.
  // A typed `/context` or `/usage` answer shows its structured copy as tables (W3-05).
  // A block the CLI withdrew (a refused answer another model replaced, P13) folds to one
  // quiet line that can show it again.
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import UsageAnswer from '$lib/components/usage/UsageAnswer.svelte';
  import type { TextItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';

  let { item, muted = false }: { item: TextItem; muted?: boolean } = $props();
  const t = i18n.t;
  let shown = $state(false);
</script>

{#if item.report}
  <UsageAnswer report={item.report} />
{:else if item.retracted}
  <div data-retracted={item.retracted}>
    <p class="flex items-center gap-2 text-label leading-5 text-faint">
      <Undo2 class="size-3.5 shrink-0" />
      <span class="min-w-0">{t(`notice.retracted.${item.retracted}`)}</span>
      <button
        type="button"
        class="shrink-0 text-muted underline decoration-fg/20 underline-offset-[3px] hover:text-fg"
        aria-expanded={shown}
        onclick={() => (shown = !shown)}
      >
        {shown ? t('notice.retracted.hide') : t('notice.retracted.show')}
      </button>
    </p>
    {#if shown}
      <div class="mt-1.5 border-l border-line pl-3">
        <Markdown blocks={item.blocks} streaming={false} class="md-muted" />
      </div>
    {/if}
  </div>
{:else}
  <Markdown blocks={item.blocks} streaming={item.streaming} class={muted ? 'md-muted' : undefined} />
{/if}
