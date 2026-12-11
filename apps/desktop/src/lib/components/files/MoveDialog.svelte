<script lang="ts">
  // The question of a drop in the Files tree. Where no file of the same name is there: "Move here?".
  // Where there are: "Replace N files?" (ReplaceFilesDialog): the old ones go to the Recycle Bin, and a
  // folder of the same name takes what the dropped folder holds (it is never replaced whole). What
  // cannot be replaced (a file with unsaved edits or one agents read as they start, a link, a file and
  // a folder of one name) stays where it is, and the question says so. Nothing moves without the
  // click. Names show as the rows show them: their hidden characters as tokens.
  import { visibleText } from '@monolith/design-system/visibleText';
  import { Button, Dialog } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { type MovePlan, nameOf } from '$lib/workspace/tree';
  import ReplaceFilesDialog from './ReplaceFilesDialog.svelte';

  let { plan, onmove, oncancel }: { plan: MovePlan | null; onmove: () => void; oncancel: () => void } =
    $props();
  const t = i18n.t;

  /** Names the question lists at most. */
  const LISTED = 200;

  let folder = $derived(plan?.folder ? visibleText(nameOf(plan.folder)) : t('files.rootFolder'));
  /** A path as shown below the folder it goes into. */
  const below = (path: string): string => {
    const base = plan?.folder ?? '';
    return base && path.toLowerCase().startsWith(`${base.toLowerCase()}/`)
      ? path.slice(base.length + 1)
      : path;
  };
  let replaced = $derived(plan?.replaced ?? []);
  /** What stays where it is, in a sentence. */
  let kept = $derived.by(() => {
    const names = (plan?.kept ?? []).map((p) => visibleText(nameOf(p)));
    if (names.length === 0) return undefined;
    return names.length === 1
      ? t('files.move.keptOne', { name: names[0] ?? '' })
      : t('files.move.kept', { names: names.slice(0, 5).join(', '), count: names.length });
  });
  let moves = $derived.by(() => {
    if (!plan) return '';
    return plan.paths.length === 1
      ? t('files.moveOne', { name: visibleText(nameOf(plan.paths[0] ?? '')), folder })
      : t('files.moveMany', { count: plan.paths.length, folder });
  });
</script>

{#if plan && replaced.length > 0}
  <ReplaceFilesDialog
    open
    names={replaced.slice(0, LISTED).map(below)}
    count={replaced.length}
    where={folder}
    note={t('files.clashBin')}
    {kept}
    onreplace={onmove}
    {oncancel}
  />
{:else}
  <Dialog
    open={plan !== null}
    title={t('files.moveTitle')}
    description={moves}
    kind="alert"
    size="sm"
    initialFocus="primary"
    onclose={oncancel}
    data-move-dialog
  >
    {#if kept}<p class="text-muted" data-clash-kept>{kept}</p>{/if}
    {#snippet actions()}
      <Button variant="ghost" data-safe onclick={oncancel}>{t('ui.cancel')}</Button>
      <Button variant="primary" hint="Enter" disabled={(plan?.steps.length ?? 0) === 0} onclick={onmove}>
        {t('files.moveConfirm')}
      </Button>
    {/snippet}
  </Dialog>
{/if}
