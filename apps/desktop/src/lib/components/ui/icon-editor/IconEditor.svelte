<script lang="ts">
  // The icon editor of an AI account, a browser profile or a project: on the left the preview, the
  // mark in its places at their sizes; on the right two steps, the sign, then the colour, switched
  // by two buttons that each show what is chosen. What is under the pointer is tried in the preview
  // at once; Done keeps the draft, Cancel and Escape leave the look as it was, Reset goes back to
  // the letters of its name. The same two columns in a popover (`MarkEdit`) or in a page (`flat`).
  import { untrack } from 'svelte';
  import { emojiTitle, type EmojiTable } from '$lib/emoji';
  import { colorName, glyphName } from '$lib/glyphNames';
  import { i18n } from '$lib/i18n/index.svelte';
  import { glyphOf, identityMark, PLAIN_SIGN, sameLook, type MarkLook, type MarkSign } from '$lib/identity';
  import { cn } from '$lib/utils';
  import Button from '../Button.svelte';
  import { ChevronLeft, ChevronRight, RotateCcw } from '../icons';
  import Pressable from '../Pressable.svelte';
  import ColorStep from './ColorStep.svelte';
  import MarkOf from './MarkOf.svelte';
  import { noteRecent } from './model';
  import Preview from './Preview.svelte';
  import SignStep from './SignStep.svelte';
  import type { IconEditorProps } from './types';

  let {
    kind,
    name,
    sub = null,
    mono = false,
    value,
    made,
    reset,
    used = [],
    chats = [],
    flat = false,
    onsave,
    oncancel,
    ondraft,
  }: IconEditorProps = $props();

  const t = i18n.t;

  let draft = $state<MarkLook>(untrack(() => ({ ...value })));
  let step = $state<'sign' | 'color'>('sign');
  let trySign = $state<MarkSign | null>(null);
  let tryColor = $state<string | null>(null);
  let table = $state<EmojiTable | null>(null);
  let busy = $state(false);
  let failed = $state<string | null>(null);

  let shown = $derived<MarkLook>({
    ...draft,
    ...(trySign ?? {}),
    color: tryColor ?? draft.color,
  });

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
  let swatch = $derived(draft.color ? identityMark(draft.color).fill : null);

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

  const stepClass = (on: boolean) =>
    cn(
      'flex h-[42px] min-w-0 items-center gap-[9px] rounded-sm pr-2.5 pl-2 text-left transition-colors',
      on ? 'surface-card text-fg ring-1 ring-line-strong' : 'text-muted over:bg-hover over:text-fg',
    );
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (Escape, which is Cancel) -->
<div
  class={cn(
    'grid grid-cols-[248px_392px] overflow-hidden text-base text-fg select-none surface-card',
    !flat && 'rounded-lg',
    flat && 'rounded-lg border border-line-strong',
  )}
  {onkeydown}
  data-icon-editor={kind}
>
  <Preview
    {kind}
    look={shown}
    {name}
    {sub}
    {mono}
    {made}
    trying={trySign !== null || tryColor !== null}
    {chats}
  />

  <!-- As high in every step and tab: the popover keeps its place while the user looks around. -->
  <div class="flex h-[468px] min-w-0 flex-col gap-2.5 px-3.5 pt-3 pb-2">
    <div
      class="grid grid-cols-2 gap-[3px] rounded-md bg-selected p-[3px]"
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
        {#if step === 'color'}<ChevronLeft size={14} class="-mr-1 -ml-0.5 shrink-0 text-faint" />{/if}
        <span class="grid size-6 shrink-0 place-items-center">
          <MarkOf {kind} look={draft} {name} {made} size={24} />
        </span>
        <span class="grid min-w-0 flex-1 leading-tight">
          <span class="text-caption text-faint">{t('mark.editor.sign')}</span>
          <span class="truncate text-row font-medium">{signName}</span>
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
              swatch ? 'identity-fill' : 'bg-selected inset-ring-1 inset-ring-line-strong',
            )}
            style:border-radius={kind === 'account' ? '999px' : '6px'}
            style:--fill-from={swatch?.[0]}
            style:--fill-mid={swatch?.[1]}
            style:--fill-to={swatch?.[2]}
            data-step-swatch
          ></span>
        </span>
        <span class="grid min-w-0 flex-1 leading-tight">
          <span class="text-caption text-faint">{t('mark.editor.colour')}</span>
          <span class="truncate text-row font-medium">{colourName}</span>
        </span>
        {#if step === 'sign'}<ChevronRight size={14} class="shrink-0 text-faint" />{/if}
      </Pressable>
    </div>

    {#if step === 'sign'}
      <SignStep
        {kind}
        look={draft}
        {name}
        {made}
        bind:table
        onhover={(sign) => (trySign = sign)}
        onpick={(sign) => {
          trySign = null;
          change(sign);
        }}
      />
    {:else}
      <ColorStep
        {kind}
        look={draft}
        {name}
        {made}
        {used}
        onhover={(color) => (tryColor = color)}
        onpick={(color) => {
          tryColor = null;
          change({ color });
        }}
      />
    {/if}
  </div>

  <div class="col-span-2 flex items-center gap-2 border-t border-line px-3.5 py-2.5" data-editor-foot>
    <Button variant="ghost" icon={RotateCcw} disabled={busy} onclick={backToMade} data-editor-reset>
      {t('mark.editor.reset')}
    </Button>
    {#if failed}
      <span class="min-w-0 flex-1 truncate text-label text-error" role="alert">{failed}</span>
    {:else}
      <span class="flex-1"></span>
    {/if}
    <Button variant="ghost" data-safe disabled={busy} onclick={oncancel}>{t('ui.cancel')}</Button>
    <Button variant="primary" {busy} onclick={() => void done()} data-editor-done>
      {t('mark.editor.done')}
    </Button>
  </div>
</div>
