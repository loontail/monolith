<script lang="ts">
  // A browser profile's row while it is edited, or the new one at the foot: its name,
  // its icon, its colour, Cancel and Save. Escape is Cancel and stays here; what the core refuses is
  // said under the name, which keeps the focus.
  import { tick } from 'svelte';
  import { BrowserProfileMark, Button, ColorDots, GlyphTiles, Input } from '$lib/components/ui';
  import { glyphItems } from '$lib/glyphNames';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { RING_COLORS } from '$lib/identity';

  interface Props {
    label: string;
    color: string;
    glyph: string;
    /** Stores it; what is wrong with it, or null. */
    onsave: (label: string, color: string, glyph: string) => Promise<string | null>;
    oncancel: () => void;
  }

  let { label: first, color: firstColor, glyph: firstGlyph, onsave, oncancel }: Props = $props();
  const t = i18n.t;

  const COLOR_NAMES: readonly MessageKey[] = [
    'browser.color.violet',
    'browser.color.blue',
    'browser.color.teal',
    'browser.color.magenta',
    'browser.color.indigo',
    'browser.color.steel',
    'browser.color.rust',
    'browser.color.olive',
  ];
  let colors = $derived(
    RING_COLORS.map((value, i) => ({ value, label: t(COLOR_NAMES[i] ?? 'browser.profiles.color') })),
  );

  // svelte-ignore state_referenced_locally (what it starts from; the form keeps its own)
  let label = $state(first);
  // svelte-ignore state_referenced_locally
  let color = $state(firstColor);
  // svelte-ignore state_referenced_locally
  let glyph = $state(firstGlyph);
  let wrong = $state<string | null>(null);
  let saving = $state(false);
  let field = $state<HTMLInputElement | null>(null);
  const id = $props.id();

  /** In view as a whole, the name selected. */
  function shown(form: HTMLElement): void {
    form.scrollIntoView({ block: 'nearest' });
    void tick().then(() => {
      field?.focus();
      field?.select();
    });
  }

  async function save(): Promise<void> {
    if (saving || label.trim() === '') return;
    saving = true;
    wrong = await onsave(label, color, glyph);
    saving = false;
    if (wrong === null) return;
    await tick();
    field?.focus();
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (!saving) oncancel();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape of the fields in it) -->
<form
  class="flex min-w-0 flex-col gap-2 px-3.5 py-[11px]"
  onsubmit={(e) => {
    e.preventDefault();
    void save();
  }}
  {onkeydown}
  {@attach shown}
  data-profile-form
>
  <div class="flex min-w-0 items-center gap-[13px]">
    <BrowserProfileMark {label} {color} {glyph} size={24} />
    <Input
      bind:ref={field}
      bind:value={label}
      size="sm"
      class="min-w-0 flex-1"
      maxlength={40}
      aria-label={t('browser.profiles.name')}
      aria-describedby={wrong ? `${id}-wrong` : undefined}
      invalid={wrong !== null}
      oninput={() => (wrong = null)}
      data-profile-name
    />
  </div>
  {#if wrong}
    <p id="{id}-wrong" class="pl-[37px] text-label text-error" role="alert">{wrong}</p>
  {/if}
  <GlyphTiles label={t('mark.glyphs')} items={glyphItems(t)} bind:value={glyph} class="ml-[37px]">
    {#snippet mark(sign)}<BrowserProfileMark {label} {color} glyph={sign} size={24} />{/snippet}
  </GlyphTiles>
  <div class="flex min-w-0 flex-wrap items-center gap-2 pl-[37px]">
    <ColorDots label={t('browser.profiles.color')} items={colors} bind:value={color} data-profile-colors />
    <span class="flex-1"></span>
    <Button variant="ghost" size="sm" disabled={saving} onclick={oncancel}>{t('browser.cancel')}</Button>
    <Button variant="primary" size="sm" type="submit" disabled={label.trim() === ''} busy={saving}>
      {t('browser.profiles.save')}
    </Button>
  </div>
</form>
