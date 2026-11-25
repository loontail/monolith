<script lang="ts">
  // Preformatted text from a request (tool input as JSON, a command): selectable, scrolls.
  // Hidden characters show as tokens (BT-06); a long text shows its first CODE_LINE_CAP lines
  // (and at most CODE_CHAR_CAP characters) until "Show all" (CU-21).
  import { capText } from '$lib/cards/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import VisibleText from './VisibleText.svelte';

  let { text, label, class: className }: { text: string; label?: string; class?: string } = $props();
  const t = i18n.t;

  let all = $state(false);
  let cut = $derived(capText(text));
  let shown = $derived(all ? text : cut.text);
</script>

<div class="flex flex-col">
  <pre
    aria-label={label}
    class={cn(
      'max-h-72 overflow-auto rounded-md border border-line surface-ground px-3 py-2.5 font-mono text-code whitespace-pre-wrap text-fg select-text [overflow-wrap:anywhere]',
      cut.more && !all && 'rounded-b-none',
      className,
    )}><VisibleText text={shown} /></pre>
  {#if cut.more && !all}
    <div
      class="flex items-center gap-3 rounded-b-md border border-t-0 border-line surface-ground px-3 py-1.5 text-caption"
    >
      <button type="button" class="text-muted hover:text-fg" onclick={() => (all = true)} data-code-show-all>
        {t('card.code.showAll', { count: cut.lines })}
      </button>
    </div>
  {/if}
</div>
