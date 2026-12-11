<script lang="ts">
  // A file in conflict that has no text of two sides to merge: deleted on one side (the other's
  // version is in the work tree), deleted on both, added on one, a picture or another file that is
  // no text, a link, a submodule, or text too large for the tool. One card says what happened and
  // offers the two ways out: keep it or delete it, or take one side whole.
  import { Button, CutText } from '@monolith/design-system';
  import { FileOff, GitMerge } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import type { ConflictView } from '$lib/git/api';
  import { i18n } from '$lib/i18n/index.svelte';

  type Way = 'keep' | 'delete' | 'current' | 'incoming';

  interface Props {
    read: ConflictView;
    /** The file's name. */
    name: string;
    busy: boolean;
    onresolve: (how: Way) => void;
  }

  let { read, name, busy, onresolve }: Props = $props();
  const t = i18n.t;

  let file = $derived(visibleText(name));
  let a = $derived(visibleText(read.current.label));
  let b = $derived(visibleText(read.incoming.label));

  /** What happened, and the ways out with what each keeps. */
  let card = $derived.by((): { text: string; ways: { way: Way; label: string; detail: string }[] } => {
    const keep = (detail: string) => ({ way: 'keep' as const, label: t('git.merge.card.keep'), detail });
    const drop = (detail: string) => ({ way: 'delete' as const, label: t('git.merge.card.delete'), detail });
    const side = (way: 'current' | 'incoming') => ({
      way,
      label: t(way === 'current' ? 'git.merge.card.takeA' : 'git.merge.card.takeB'),
      detail: way === 'current' ? a : b,
    });
    switch (read.kind) {
      case 'bothDeleted':
        return { text: t('git.merge.card.deletedBoth', { file }), ways: [drop(t('git.merge.card.asBoth'))] };
      case 'deletedByUs':
        return {
          text: t('git.merge.card.deletedIn', { file, deleted: a, changed: b }),
          ways: [
            keep(t('git.merge.card.keepAs', { side: b })),
            drop(t('git.merge.card.dropAs', { side: a })),
          ],
        };
      case 'deletedByThem':
        return {
          text: t('git.merge.card.deletedIn', { file, deleted: b, changed: a }),
          ways: [
            keep(t('git.merge.card.keepAs', { side: a })),
            drop(t('git.merge.card.dropAs', { side: b })),
          ],
        };
      case 'addedByUs':
      case 'addedByThem':
        return {
          text: t('git.merge.card.addedIn', { file, side: read.kind === 'addedByUs' ? a : b }),
          ways: [keep(t('git.merge.card.keepAdded')), drop(t('git.merge.card.dropAdded'))],
        };
      default:
        return {
          text: t(read.tooLarge ? 'git.merge.card.large' : 'git.merge.card.notText', { file }),
          ways: [side('current'), side('incoming')],
        };
    }
  });
  let Icon = $derived(read.kind === 'bothChanged' || read.kind === 'bothAdded' ? GitMerge : FileOff);
</script>

<div
  class="flex min-h-0 flex-1 items-start justify-center overflow-auto px-glyph py-10"
  data-merge-card={read.kind}
>
  <div class="flex w-full max-w-state flex-col gap-4 rounded-md border border-line surface-card p-5">
    <div class="flex items-start gap-3">
      <Icon size={20} class="mt-px shrink-0 text-muted" />
      <p class="min-w-0 flex-1 wrap-anywhere">{card.text}</p>
    </div>
    <div class="grid gap-2" style:grid-template-columns="repeat({card.ways.length}, minmax(0, 1fr))">
      {#each card.ways as way (way.way)}
        <div class="flex min-w-0 flex-col gap-2 rounded-sm border border-line p-3">
          <CutText text={way.detail} tip class="text-label text-muted" />
          <Button
            variant="outline"
            size="sm"
            {busy}
            onclick={() => onresolve(way.way)}
            data-merge-way={way.way}
          >
            {way.label}
          </Button>
        </div>
      {/each}
    </div>
  </div>
</div>
