<script lang="ts" module>
  import type { FailedItem } from '$lib/chat/timeline.svelte';

  /** Why a chat takes no message, in the composer's place. */
  export type BarKind = 'archived' | 'worktreeRemoved' | 'folderMissing' | 'cannotContinue';

  /** What the CLI cannot go on with: its conversation is gone, or a branch was never made of it. */
  export function lost(item: { kind: string } | undefined): boolean {
    if (item?.kind !== 'failed') return false;
    const { failure } = item as FailedItem;
    return (
      failure.cause === 'start' &&
      (failure.reason === 'conversationNotFound' || failure.subtype === 'forkFailed')
    );
  }

  /** The bar a chat shows; null: the composer. */
  export function barOf(facts: {
    archived: boolean;
    worktreeRemoved: boolean;
    folderMissing: boolean;
    running: boolean;
    last: { kind: string } | undefined;
  }): BarKind | null {
    if (facts.archived) return 'archived';
    // The CLI said so itself: whatever still runs cannot go on with it.
    if (lost(facts.last)) return 'cannotContinue';
    if (facts.running) return null;
    if (facts.worktreeRemoved) return 'worktreeRemoved';
    return facts.folderMissing ? 'folderMissing' : null;
  }
</script>

<script lang="ts">
  // In the composer's place when a chat takes no message: archived, its worktree removed, its folder
  // missing, its conversation lost. One button, on its click: 32 in a plate of 52, 10 from its end
  // as from its top and foot (under glass the padding takes the border's pixel).
  import { Button, CutText } from '$lib/components/ui';
  import { Archive, Branch, CircleAlert, Folder } from '$lib/components/ui/icons';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { IconComponent } from '$lib/components/ui';

  let {
    kind,
    busy = false,
    onaction,
  }: {
    kind: BarKind;
    busy?: boolean;
    onaction: () => void;
  } = $props();

  const t = i18n.t;
  const BAR: Readonly<Record<BarKind, { icon: IconComponent; text: MessageKey; action: MessageKey }>> = {
    archived: { icon: Archive, text: 'bar.archived', action: 'bar.unarchive' },
    worktreeRemoved: { icon: Branch, text: 'bar.worktreeRemoved', action: 'bar.newChat' },
    folderMissing: { icon: Folder, text: 'bar.folderMissing', action: 'bar.openSettings' },
    cannotContinue: { icon: CircleAlert, text: 'bar.cannotContinue', action: 'bar.newChat' },
  };
  let bar = $derived(BAR[kind]);
</script>

<div
  class="flex h-[52px] min-w-0 items-center gap-[11px] rounded-md border border-line-strong surface-card pr-[9px] pl-3.5 glass:pr-2.5 glass:pl-[15px]"
  data-composer-bar
  data-dock-plate
  role="status"
  data-measure="composer-bar"
  data-bar={kind}
>
  <bar.icon size={16} class="shrink-0 text-muted" />
  <CutText text={t(bar.text)} class="flex-1" />
  <Button variant="quiet" {busy} onclick={onaction}>{t(bar.action)}</Button>
</div>
