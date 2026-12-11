<script lang="ts">
  // Settings, Keyboard: the actions whose keys can be
  // chosen, in the keymap's order, with their keys as they are now. A click on the keys records new
  // ones; "Reset" is the one way back to the defaults, and "Shortcuts reset" with Undo stands under the
  // title until the next change, inside the window, where the keyboard reaches it. The keymap decides
  // what may be bound and stores it (stores/keymap.svelte.ts). A control that goes away hands the focus
  // on: Reset to Undo, Undo back to Reset, Replace and Cancel to their row's keys. Esc while a row asks
  // Replace or Cancel is its Cancel, not the window's close.
  import { tick } from 'svelte';
  import { Button, CardList, KeysText, Notice, SettingRow } from '@monolith/design-system';
  import { Info } from '@monolith/design-system/icons';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { BINDABLE_ACTIONS, type ActionGroup, type BindableId } from '$lib/keys/actions';
  import type { Chord } from '$lib/keys/chord';
  import { keymap, settings } from '$lib/stores';
  import KeyRecorder from './KeyRecorder.svelte';
  import SettingsPage from './SettingsPage.svelte';

  const t = i18n.t;
  /** The keys a refusal names ("Needs Ctrl or Alt"), as caps. */
  const MODIFIERS = { ctrl: ['Ctrl'], alt: ['Alt'] } as const;
  const groups: readonly { id: ActionGroup; label: MessageKey }[] = [
    { id: 'everywhere', label: 'settings.keys.everywhere' },
    { id: 'chat', label: 'settings.keys.inChat' },
  ];

  /** The action whose keys are recorded. */
  let recording = $state<BindableId | null>(null);
  /** Why the keys that were pressed are not its own: another action has them, or nothing may. */
  let refused = $state.raw<
    { id: BindableId; chord: Chord; by: BindableId } | { id: BindableId; why: MessageKey } | null
  >(null);
  /** The action changed last: where "Not saved" stands; null: all of them at once. */
  let changed = $state<BindableId | null>(null);
  let notSaved = $derived(settings.failed.get('ui.keymap'));
  /** The chords before the last Reset, while Undo can bring them back. */
  let undo = $state.raw<typeof keymap.overrides | null>(null);
  let resetButton = $state<HTMLButtonElement | null>(null);
  let undoButton = $state<HTMLButtonElement | null>(null);

  function begin(id: BindableId): void {
    refused = null;
    recording = id;
  }

  function end(): void {
    recording = null;
    if (refused && 'why' in refused) refused = null;
  }

  /** The keys of a row, once the row shows them. */
  async function toKeys(id: BindableId): Promise<void> {
    await tick();
    document.querySelector<HTMLElement>(`[data-setting-row="key-${id}"] [data-key-recorder]`)?.focus();
  }

  /** Reset, where it can act; else the first keys. */
  async function toReset(): Promise<void> {
    await tick();
    const first = BINDABLE_ACTIONS[0];
    if (resetButton && !resetButton.disabled) resetButton.focus();
    else if (first) await toKeys(first.id);
  }

  function set(id: BindableId, chord: Chord | null): void {
    const result = keymap.set(id, chord);
    if ('ok' in result) {
      refused = null;
      changed = id;
      undo = null;
      end();
    } else if ('conflict' in result) {
      if (chord) refused = { id, chord, by: result.conflict };
      end();
    } else {
      refused = {
        id,
        why: result.invalid === 'reserved' ? 'settings.keys.reserved' : 'settings.keys.needsModifier',
      };
    }
  }

  function replace(): void {
    if (!refused || !('by' in refused)) return;
    const id = refused.id;
    if (keymap.replace(id, refused.chord)) {
      changed = id;
      undo = null;
    }
    refused = null;
    void toKeys(id);
  }

  function cancel(): void {
    if (!refused) return;
    const id = refused.id;
    refused = null;
    void toKeys(id);
  }

  /** Esc in a row that asks Replace or Cancel is its Cancel: the question goes, the window stays. */
  function escAsks(id: BindableId, event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (refused?.id !== id || !('by' in refused)) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }

  async function reset(): Promise<void> {
    const before = keymap.overrides;
    refused = null;
    changed = null;
    undo = before;
    const stored = keymap.reset();
    // Reset is disabled now: Undo, which stands in its place, takes the focus.
    await tick();
    undoButton?.focus();
    if ((await stored) || undo !== before) return;
    // Not stored: the keys are back as they were, and nothing is to be undone. The page says why.
    undo = null;
    await toReset();
  }

  async function takeBack(): Promise<void> {
    const before = undo;
    if (!before) return;
    undo = null;
    changed = null;
    void keymap.put(before);
    await toReset();
  }

  function label(id: BindableId): string {
    const action = BINDABLE_ACTIONS.find((a) => a.id === id);
    return action ? t(action.label) : '';
  }

  /** What a row says under its name: words, or why its keys were refused, whose keys are caps. */
  function detail(id: BindableId): {
    text: string | undefined;
    why?: MessageKey;
    tone: 'muted' | 'attention' | 'error';
  } {
    if (refused?.id === id)
      return 'by' in refused
        ? { text: t('settings.keys.usedBy', { action: label(refused.by) }), tone: 'attention' }
        : { text: undefined, why: refused.why, tone: 'attention' };
    if (notSaved !== undefined && changed === id)
      return { text: t('settings.state.notSaved', { reason: notSaved }), tone: 'error' };
    return { text: undefined, tone: 'muted' };
  }
</script>

<SettingsPage title={t('settings.nav.keyboard')}>
  {#snippet actions()}
    <Button
      bind:ref={resetButton}
      variant="ghost"
      size="sm"
      disabled={!keymap.changed}
      onclick={() => void reset()}
    >
      {t('settings.keys.reset')}
    </Button>
  {/snippet}
  {#if undo !== null}
    <Notice icon={Info} tone="muted" data-keys-reset>
      {t('settings.keys.wasReset')}
      {#snippet actions()}
        <Button bind:ref={undoButton} variant="ghost" size="sm" onclick={() => void takeBack()}>
          {t('ui.undo')}
        </Button>
      {/snippet}
    </Notice>
  {/if}
  {#if notSaved !== undefined && changed === null}
    <p class="text-label text-error" role="alert">
      {t('settings.state.notSaved', { reason: notSaved })}
    </p>
  {/if}
  {#each groups as group (group.id)}
    <CardList label={t(group.label)} density="settings" data-settings-group={group.id}>
      {#each BINDABLE_ACTIONS.filter((action) => action.group === group.id) as action (action.id)}
        {@const said = detail(action.id)}
        {#snippet why()}{#if said.why}<KeysText message={t(said.why)} keys={MODIFIERS} />{/if}{/snippet}
        <SettingRow
          label={t(action.label)}
          detail={said.why ? why : said.text}
          detailTone={said.tone}
          data-setting-row="key-{action.id}"
          data-measure="setting-row"
          onkeydown={(event: KeyboardEvent) => escAsks(action.id, event)}
        >
          {#if refused?.id === action.id && 'by' in refused}
            <Button variant="ghost" size="sm" onclick={replace}>{t('settings.keys.replace')}</Button>
            <Button variant="ghost" size="sm" onclick={cancel}>{t('settings.keys.cancel')}</Button>
          {/if}
          <!-- While another action has the keys that were pressed, they are shown: Replace takes them. -->
          <KeyRecorder
            name={t(action.label)}
            caps={refused?.id === action.id && 'by' in refused
              ? keymap.chordCaps(refused.chord)
              : keymap.caps(action.id)}
            recording={recording === action.id}
            onbegin={() => begin(action.id)}
            onend={end}
            onchord={(chord) => set(action.id, chord)}
          />
        </SettingRow>
      {/each}
    </CardList>
  {/each}
</SettingsPage>
