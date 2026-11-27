<script lang="ts">
  // The end of a turn: the files it changed, and Copy under the last answer of the chat. Copy always
  // stands there (H19: no action shows only under the pointer).
  import { IconButton } from '$lib/components/ui';
  import { Check, Copy } from '$lib/components/ui/icons';
  import type { TextItem } from '$lib/chat/timeline.svelte';
  import type { TurnFile } from '$lib/chat/turnFiles';
  import { i18n } from '$lib/i18n/index.svelte';
  import ChangedFilesMenu from './ChangedFilesMenu.svelte';

  interface Props {
    files: readonly TurnFile[];
    /** The texts of the last answer, for Copy. */
    answer: readonly TextItem[];
  }

  let { files, answer }: Props = $props();
  const t = i18n.t;

  const SHOWN_MS = 1400;
  let copied = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => () => clearTimeout(timer));

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(answer.map((a) => a.text).join('\n\n'));
    } catch {
      // The clipboard is another program's for now: the button says nothing it did not do.
      return;
    }
    copied = true;
    clearTimeout(timer);
    timer = setTimeout(() => (copied = false), SHOWN_MS);
  }
</script>

<div class="flex h-[26px] items-center gap-3" data-measure="foot" data-turn-foot>
  {#if files.length > 0}<ChangedFilesMenu {files} />{/if}
  {#if answer.length > 0}
    <IconButton
      label={copied ? t('ui.copied') : t('work.copyAnswer')}
      icon={copied ? Check : Copy}
      size="sm"
      onclick={() => void copy()}
      data-copy-answer
    />
  {/if}
</div>
