<script lang="ts" module>
  /** How a drop goes on: where no name is taken it moves; a taken one is replaced, kept beside, or left. */
  export type MoveAnswer = 'move' | 'replace' | 'keep' | 'skip';
</script>

<script lang="ts">
  // The question of a drop in the Files tree: "Move here?", or, where names are
  // taken in the folder, Replace (what is there goes to the Recycle Bin), Keep both (the moved one
  // takes "name (2)"), or Skip (those stay where they are). Nothing moves without the click. Names
  // show as the rows show them: their hidden characters as tokens.
  import { visibleText } from '$lib/cards/visibleText';
  import { Button, Dialog } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { type MoveAsk, nameOf } from '$lib/workspace/tree';

  let {
    ask,
    onanswer,
    oncancel,
  }: { ask: MoveAsk | null; onanswer: (how: MoveAnswer) => void; oncancel: () => void } = $props();
  const t = i18n.t;

  let folder = $derived(ask?.folder ? visibleText(nameOf(ask.folder)) : t('files.rootFolder'));
  let clashes = $derived(ask?.clashes ?? []);
  let all = $derived(!!ask && clashes.length === ask.paths.length);
  let moves = $derived.by(() => {
    if (!ask) return '';
    return ask.paths.length === 1
      ? t('files.moveOne', { name: visibleText(nameOf(ask.paths[0] ?? '')), folder })
      : t('files.moveMany', { count: ask.paths.length, folder });
  });
  let taken = $derived(
    clashes.length === 1
      ? t('files.clashOne', { name: visibleText(nameOf(clashes[0] ?? '')), folder })
      : t('files.clashMany', { count: clashes.length, folder }),
  );
</script>

<Dialog
  open={ask !== null}
  title={clashes.length > 0 ? t('files.clashTitle') : t('files.moveTitle')}
  kind="alert"
  size="sm"
  initialFocus={clashes.length > 0 ? 'safe' : 'primary'}
  onclose={oncancel}
  data-move-dialog
>
  {#if clashes.length === 0}
    <p class="text-muted">{moves}</p>
  {:else}
    <p class="text-muted">{taken}{all ? '' : ` ${t('files.clashOthers')}`}</p>
    {#if ask?.replace}<p class="text-muted">{t('files.clashBin')}</p>{/if}
  {/if}
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={oncancel}>{t('ui.cancel')}</Button>
    {#if clashes.length === 0}
      <Button variant="primary" onclick={() => onanswer('move')}>{t('files.moveConfirm')}</Button>
    {:else}
      {#if !all}
        <Button variant="ghost" onclick={() => onanswer('skip')} data-move-answer="skip">
          {t('files.skip')}
        </Button>
      {/if}
      {#if ask?.replace}
        <Button variant="ghost" onclick={() => onanswer('replace')} data-move-answer="replace">
          {t('files.replace')}
        </Button>
      {/if}
      <Button variant="primary" onclick={() => onanswer('keep')} data-move-answer="keep">
        {t('files.keepBoth')}
      </Button>
    {/if}
  {/snippet}
</Dialog>
