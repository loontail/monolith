<script lang="ts">
  // A browser profile's row while it is edited, or the new one at the foot: its name, its icon and
  // colour (the pencil over its mark opens the icon editor), Cancel and Save. Escape is Cancel and
  // stays here; what the core refuses is said under the name, which keeps the focus.
  import { tick } from 'svelte';
  import { BrowserProfileMark, Button, Input, MarkEdit, type UsedColor } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { initials, type MarkLook } from '@monolith/design-system/identity';

  interface Props {
    label: string;
    look: MarkLook;
    /** The colours of the other profiles. */
    used: readonly UsedColor[];
    /** Stores it; what is wrong with it, or null. */
    onsave: (label: string, look: MarkLook) => Promise<string | null>;
    oncancel: () => void;
  }

  let { label: first, look: firstLook, used, onsave, oncancel }: Props = $props();
  const t = i18n.t;

  // svelte-ignore state_referenced_locally (what it starts from; the form keeps its own)
  let label = $state(first);
  // svelte-ignore state_referenced_locally
  let look = $state<MarkLook>(firstLook);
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
    wrong = await onsave(label, look);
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
  class="flex min-w-0 flex-col gap-2 px-card py-2.5"
  onsubmit={(e) => {
    e.preventDefault();
    void save();
  }}
  {onkeydown}
  {@attach shown}
  data-profile-form
>
  <div class="flex min-w-0 items-center gap-3">
    <MarkEdit
      variant="cover"
      label={t('mark.editor.changeOf', { name: label.trim() || t('browser.profiles.name') })}
      editor={{
        kind: 'browser',
        name: label.trim(),
        value: look,
        made: [...initials(label)][0] ?? '?',
        used,
        onsave: (next) => {
          look = next;
          return null;
        },
      }}
      data-profile-look
    >
      {#snippet mark()}
        <BrowserProfileMark
          {label}
          color={look.color ?? ''}
          glyph={look.glyph}
          emoji={look.emoji}
          letters={look.letters}
          size={24}
        />
      {/snippet}
    </MarkEdit>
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
    <p id="{id}-wrong" class="pl-9 text-label text-error" role="alert">{wrong}</p>
  {/if}
  <div class="flex min-w-0 flex-wrap items-center gap-2 pl-9">
    <span class="flex-1"></span>
    <Button variant="ghost" size="sm" disabled={saving} onclick={oncancel}>{t('browser.cancel')}</Button>
    <Button variant="primary" size="sm" type="submit" disabled={label.trim() === ''} busy={saving}>
      {t('browser.profiles.save')}
    </Button>
  </div>
</form>
