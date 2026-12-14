<script lang="ts">
  // The keys of an action, and the place where others are recorded: a click or Enter starts, the next
  // chord is taken, Backspace clears, Esc, a click elsewhere or the focus going ends it. While it
  // records nothing else acts on keys.
  import { Keys, Pressable } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chordOf, type Chord } from '$lib/keys/chord';
  import { keymap } from '$lib/stores';
  import { cn } from '@monolith/design-system/utils';

  let {
    name,
    caps,
    recording,
    onbegin,
    onend,
    onchord,
  }: {
    /** The action's. */
    name: string;
    caps: readonly string[];
    recording: boolean;
    onbegin: () => void;
    onend: () => void;
    /** The chord that was pressed; null: none. */
    onchord: (chord: Chord | null) => void;
  } = $props();

  const t = i18n.t;
  let button = $state<HTMLButtonElement | null>(null);

  function onkeydown(event: KeyboardEvent): void {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    const plain = !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey;
    if (plain && event.code === 'Escape') onend();
    else if (plain && event.code === 'Backspace') onchord(null);
    else {
      const chord = chordOf(event);
      if (chord) onchord(chord);
    }
  }

  function elsewhere(event: Event): void {
    if (!(event.target instanceof Node) || !button?.contains(event.target)) onend();
  }

  $effect(() => {
    if (!recording) return;
    keymap.recording = true;
    // Before the window's own keys, and before a dialog's Esc.
    window.addEventListener('keydown', onkeydown, true);
    window.addEventListener('pointerdown', elsewhere, true);
    window.addEventListener('blur', onend);
    return () => {
      keymap.recording = false;
      window.removeEventListener('keydown', onkeydown, true);
      window.removeEventListener('pointerdown', elsewhere, true);
      window.removeEventListener('blur', onend);
    };
  });
</script>

<Pressable
  bind:ref={button}
  class={cn(
    // 24 high, as a settings row's controls are, so it stands 8 from the card's end as from the row's
    // top and foot (`SettingRow`); its caps in its corners, 2 px from its ends as from its top and
    // foot, 4 round (its 6 less 2).
    'inline-flex h-6 min-w-0 shrink-0 items-center rounded-sm border px-px',
    recording ? 'border-line-strong' : 'border-transparent over:bg-hover',
  )}
  aria-label={t('settings.keys.label', {
    action: name,
    keys: recording ? t('settings.keys.press') : caps.length > 0 ? caps.join(' ') : t('settings.keys.none'),
  })}
  data-key-recorder
  data-row-control
  data-recording={recording ? '' : undefined}
  onclick={() => (recording ? onend() : onbegin())}
>
  {#if recording}
    <span class="px-1.5 text-label text-muted" aria-live="polite">{t('settings.keys.press')}</span>
  {:else if caps.length > 0}
    <Keys keys={caps} />
  {:else}
    <span class="px-1.5 text-label text-muted">{t('settings.keys.none')}</span>
  {/if}
</Pressable>
