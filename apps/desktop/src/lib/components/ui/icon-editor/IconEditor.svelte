<script lang="ts">
  // The icon editor of an AI account, a browser profile or a project: two steps, the sign, then the
  // colour, switched by two buttons that each show what is chosen. Done keeps the draft, Cancel and
  // Escape leave the look as it was, Reset goes back to the letters of its name. The same column in
  // a popover (`MarkEdit`) or in a page (`flat`).
  import { untrack } from 'svelte';
  import { emojiTitle, type EmojiTable } from '$lib/emoji';
  import { colorName, glyphName } from '$lib/glyphNames';
  import { i18n } from '$lib/i18n/index.svelte';
  import { glyphOf, identityMark, PLAIN_SIGN, sameLook, type MarkLook } from '$lib/identity';
  import { cn } from '$lib/utils';
  import Button from '../Button.svelte';
  import CutText from '../CutText.svelte';
  import { RotateCcw } from '../icons';
  import Pressable from '../Pressable.svelte';
  import ColorStep from './ColorStep.svelte';
  import MarkOf from './MarkOf.svelte';
  import { noteRecent } from './model';
  import SignStep from './SignStep.svelte';
  import type { IconEditorProps } from './types';

  let {
    kind,
    name,
    value,
    made,
    reset,
    used = [],
    flat = false,
    onsave,
    oncancel,
    ondraft,
  }: IconEditorProps = $props();

  const t = i18n.t;

  let draft = $state<MarkLook>(untrack(() => ({ ...value })));
  let step = $state<'sign' | 'color'>('sign');
  let table = $state<EmojiTable | null>(null);
  let busy = $state(false);
  let failed = $state<string | null>(null);

  function change(next: Partial<MarkLook>): void {
    draft = { ...draft, ...next };
    failed = null;
    ondraft?.(draft);
  }

  /** The chosen sign's name, for the step's button. */
  let signName = $derived.by(() => {
    if (draft.emoji) {
      const base = draft.emoji.split('-')[0] ?? draft.emoji;
      return emojiTitle(table?.byId.get(base)?.name ?? base.replaceAll('_', ' '));
    }
    if (draft.glyph !== 'initial') return glyphName(t, glyphOf(draft.glyph));
    return draft.letters ?? made;
  });
  let colourName = $derived(colorName(t, draft.color) ?? '');
  /** The colour step's button shows the colour as the tile it draws. */
  let swatch = $derived(draft.color ? identityMark(draft.color) : null);

  async function done(): Promise<void> {
    if (busy) return;
    if (sameLook(draft, value)) return oncancel();
    busy = true;
    try {
      const wrong = await onsave(draft);
      if (wrong) {
        failed = wrong;
        return;
      }
      if (draft.emoji) noteRecent('emoji', draft.emoji);
      else if (draft.glyph !== 'initial') noteRecent('glyph', draft.glyph);
    } finally {
      busy = false;
    }
  }

  function backToMade(): void {
    change(reset ?? { ...PLAIN_SIGN, color: draft.color });
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    oncancel();
  }

  /** A step's switch, 3 px into its track's 8: 4 round. */
  const stepClass = (on: boolean) =>
    cn(
      'flex h-[42px] min-w-0 items-center gap-icon rounded-xs pr-2.5 pl-2 text-left transition-colors',
      on ? 'surface-card text-fg inset-ring inset-ring-line-strong' : 'text-muted over:bg-hover over:text-fg',
    );
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (Escape, which is Cancel) -->
<div
  class={cn(
    'grid w-[392px] overflow-hidden text-base text-fg select-none surface-card',
    !flat && 'rounded-lg',
    flat && 'rounded-lg border border-line-strong',
  )}
  {onkeydown}
  data-icon-editor={kind}
>
  <!-- As high in every step and tab: the popover keeps its place while the user looks around. -->
  <div class="flex h-[468px] min-w-0 flex-col gap-2.5 px-3.5 pt-3 pb-2">
    <div
      class="grid grid-cols-2 gap-[3px] rounded-md bg-control p-[3px]"
      role="group"
      aria-label={t('mark.editor.steps')}
      data-editor-steps
    >
      <Pressable
        class={stepClass(step === 'sign')}
        aria-pressed={step === 'sign'}
        onclick={() => (step = 'sign')}
        data-step="sign"
      >
        <span class="grid size-6 shrink-0 place-items-center">
          <MarkOf {kind} look={draft} {name} {made} size={24} />
        </span>
        <span class="grid min-w-0 flex-1 leading-tight">
          <span class="text-caption text-faint">{t('mark.editor.sign')}</span>
          <CutText text={signName} class="text-row font-medium" />
        </span>
      </Pressable>
      <Pressable
        class={stepClass(step === 'color')}
        aria-pressed={step === 'color'}
        onclick={() => (step = 'color')}
        data-step="color"
      >
        <span class="grid size-6 shrink-0 place-items-center">
          <span
            class={cn(
              'size-[22px]',
              swatch ? 'identity-tile' : 'bg-selected inset-ring-1 inset-ring-line-strong',
            )}
            style:border-radius={kind === 'account' ? '999px' : 'var(--radius-sm)'}
            style:--tile-from-light={swatch?.tile.light.from}
            style:--tile-to-light={swatch?.tile.light.to}
            style:--tile-from-dark={swatch?.tile.dark.from}
            style:--tile-to-dark={swatch?.tile.dark.to}
            style:--tile-edge={swatch?.edge}
            data-step-swatch
          ></span>
        </span>
        <span class="grid min-w-0 flex-1 leading-tight">
          <span class="text-caption text-faint">{t('mark.editor.colour')}</span>
          <CutText text={colourName} class="text-row font-medium" />
        </span>
      </Pressable>
    </div>

    {#if step === 'sign'}
      <SignStep {kind} look={draft} {name} {made} bind:table onpick={(sign) => change(sign)} />
    {:else}
      <ColorStep {kind} look={draft} {name} {made} {used} onpick={(color) => change({ color })} />
    {/if}
  </div>

  <div class="flex items-center gap-2 border-t border-line px-3.5 py-2.5" data-editor-foot>
    <Button variant="ghost" icon={RotateCcw} disabled={busy} onclick={backToMade} data-editor-reset>
      {t('mark.editor.reset')}
    </Button>
    {#if failed}
      <span class="grid min-w-0 flex-1" role="alert">
        <CutText text={failed} tip class="text-label text-error" />
      </span>
    {:else}
      <span class="flex-1"></span>
    {/if}
    <Button variant="ghost" data-safe disabled={busy} onclick={oncancel}>{t('ui.cancel')}</Button>
    <Button variant="primary" {busy} onclick={() => void done()} data-editor-done>
      {t('mark.editor.done')}
    </Button>
  </div>
</div>
