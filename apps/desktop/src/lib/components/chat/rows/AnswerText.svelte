<script lang="ts">
  // A text of the conversation: Markdown, with a soft caret while its block streams. The item parses
  // its own blocks (complete ones once), so a frame only touches the growing tail. A typed
  // `/context` or `/usage` answer shows its structured copy. Between the steps of opened work it is
  // set quieter (`muted`).
  import { ContextMenu } from '@monolith/design-system';
  import { Copy } from '@monolith/design-system/icons';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import UsageAnswer from '$lib/components/usage/UsageAnswer.svelte';
  import type { TextItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { copyText } from '$lib/workspace/external';
  import { selectionIn } from '../selection';

  let { item, muted = false }: { item: TextItem; muted?: boolean } = $props();
  const t = i18n.t;

  let el = $state<HTMLElement | null>(null);
  let open = $state(false);
  /** What was selected in it when the menu opened. */
  let selected = $state('');
  $effect(() => {
    if (open) selected = selectionIn(el);
  });
</script>

{#if item.report}
  <UsageAnswer report={item.report} />
{:else}
  <ContextMenu.Root bind:open>
    <ContextMenu.Trigger disabled={item.streaming}>
      {#snippet child({ props })}
        <!-- Alt+Up and Alt+Down reach it as they reach a message, and Shift+F10 opens its menu. -->
        <div {...props} bind:this={el} tabindex="-1" data-message data-answer>
          <Markdown blocks={item.blocks} streaming={item.streaming} class={muted ? 'md-muted' : undefined} />
        </div>
      {/snippet}
    </ContextMenu.Trigger>
    <ContextMenu.Content>
      <ContextMenu.Item icon={Copy} onselect={() => void copyText(item.text)}>
        {t('work.copyAnswer')}
      </ContextMenu.Item>
      {#if selected}
        <ContextMenu.Item icon={Copy} onselect={() => void copyText(selected)}>
          {t('work.copySelection')}
        </ContextMenu.Item>
      {/if}
    </ContextMenu.Content>
  </ContextMenu.Root>
{/if}
