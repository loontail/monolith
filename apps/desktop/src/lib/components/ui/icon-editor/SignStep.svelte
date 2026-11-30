<script lang="ts">
  // The icon editor's first step: the sign. Glyphs (lucide's, by groups), Emoji (the whole Fluent
  // set, by Unicode's groups, with the recent ones first and one skin tone for all that have tones)
  // or Letters (one or two, with what the name suggests). Search finds in all three at once, by name
  // and by the emoji's words; the rail of groups goes while it does. The tab, the tone, the recent
  // ones and where each grid was are kept for the next time.
  import { untrack } from 'svelte';
  import {
    EMOJI_TONES,
    emojiTitle,
    emojiUrl,
    findEmoji,
    inTone,
    loadEmoji,
    toneOf,
    type EmojiTable,
    type EmojiTone,
  } from '$lib/emoji';
  import { emojiGroupName, glyphGroupName, glyphName, toneName } from '$lib/glyphNames';
  import { i18n } from '$lib/i18n/index.svelte';
  import { GLYPH_GROUPS, MARK_GLYPHS, type MarkGlyph, type MarkLook, type MarkSign } from '$lib/identity';
  import { cn } from '$lib/utils';
  import Field from '../Field.svelte';
  import { GLYPH_ICONS, ONE_LETTER_UNDER } from '../glyphs';
  import Input from '../Input.svelte';
  import Pressable from '../Pressable.svelte';
  import SearchField from '../SearchField.svelte';
  import Segmented from '../Segmented.svelte';
  import { tipProps } from '../tip';
  import MarkOf from './MarkOf.svelte';
  import {
    keepTab,
    keepTone,
    keptTab,
    keptTone,
    recentOf,
    suggestedLetters,
    tileKey,
    type Section,
    type SignTab,
    type Tile,
  } from './model';
  import SignGrid from './SignGrid.svelte';
  import type { MarkKind } from './types';

  let {
    kind,
    look,
    name,
    made,
    table = $bindable(null),
    onhover,
    onpick,
  }: {
    kind: MarkKind;
    /** The draft. */
    look: MarkLook;
    name: string;
    made: string;
    /** The emoji's table, once loaded: the caller names the chosen one by it. */
    table?: EmojiTable | null;
    onhover: (sign: MarkSign | null) => void;
    onpick: (sign: MarkSign) => void;
  } = $props();

  const t = i18n.t;
  /** The height the grid has, px: what the column leaves it. */
  let gridHeight = $state(268);

  /** Where each tab's grid was, for this run. */
  const places: Record<string, number> = {};

  let tab = $state<SignTab>(
    untrack(() =>
      look.emoji
        ? 'emoji'
        : look.glyph !== 'initial'
          ? 'glyphs'
          : look.letters
            ? 'letters'
            : (keptTab() ?? 'emoji'),
    ),
  );
  let query = $state('');
  let tone = $state<EmojiTone | null>(untrack(() => (look.emoji ? toneOf(look.emoji) : null) ?? keptTone()));
  let toneOpen = $state(false);
  let failed = $state(false);
  let grid = $state<SignGrid | null>(null);
  let active = $state<string | null>(null);
  let scroll = $state(0);

  // The table: the first time the editor opens.
  $effect(() => {
    if (table) return;
    loadEmoji().then(
      (loaded) => (table = loaded),
      () => (failed = true),
    );
  });

  /** The ones chosen last, the current one first. */
  const recentGlyphs = untrack(() => {
    const own = look.glyph !== 'initial' && !look.emoji ? [look.glyph] : [];
    return [...new Set([...own, ...recentOf('glyph')])].filter(
      (g) => g !== 'initial' && (MARK_GLYPHS as readonly string[]).includes(g),
    ) as Exclude<MarkGlyph, 'initial'>[];
  });
  const recentEmoji = untrack(() => {
    const own = look.emoji ? [look.emoji] : [];
    return [...new Set([...own, ...recentOf('emoji')])];
  });

  const glyphTile = (id: Exclude<MarkGlyph, 'initial'>): Tile => ({
    kind: 'glyph',
    id,
    label: glyphName(t, id),
  });

  let emojiCount = $derived(table ? table.byId.size : 1595);
  let glyphCount = MARK_GLYPHS.length - 1;

  function emojiTiles(list: readonly { id: string; name: string; toned: boolean }[]): Tile[] {
    return list.map((e) => ({ kind: 'emoji', id: inTone(e.id, tone, e.toned), label: emojiTitle(e.name) }));
  }

  let glyphSections = $derived<Section[]>([
    { id: 'recent', label: t('mark.group.recent'), tiles: recentGlyphs.slice(0, 9).map(glyphTile) },
    ...GLYPH_GROUPS.map((group) => ({
      id: group.id,
      label: glyphGroupName(t, group.id),
      note: String(group.glyphs.length),
      tiles: group.glyphs.map((g) => glyphTile(g)),
    })),
  ]);

  let emojiSections = $derived.by<Section[]>(() => {
    if (!table) return [];
    const known = table;
    const recent = recentEmoji
      .map((id) => {
        const base = known.byId.get(id.split('-')[0] ?? id);
        return base ? ({ kind: 'emoji', id, label: emojiTitle(base.name) } as Tile) : null;
      })
      .filter((tile): tile is Tile => tile !== null)
      .slice(0, 9);
    return [
      { id: 'recent', label: t('mark.group.recent'), tiles: recent },
      ...known.groups.map((group) => ({
        id: group.id,
        label: emojiGroupName(t, group.id),
        note: String(group.emoji.length),
        tiles: emojiTiles(group.emoji),
      })),
    ];
  });

  let searching = $derived(query.trim() !== '');
  let foundSections = $derived.by<Section[]>(() => {
    if (!searching) return [];
    const words = query.trim().toLocaleLowerCase();
    const emoji = table ? emojiTiles(findEmoji(table, words)) : [];
    const glyphs = MARK_GLYPHS.filter((g): g is Exclude<MarkGlyph, 'initial'> => g !== 'initial')
      .map((g) => glyphTile(g))
      .filter((tile) => tile.label.toLocaleLowerCase().includes(words) || tile.id.includes(words));
    return [
      { id: 'emoji', label: t('mark.editor.found.emoji'), note: String(emoji.length), tiles: emoji },
      { id: 'glyphs', label: t('mark.editor.found.glyphs'), note: String(glyphs.length), tiles: glyphs },
    ];
  });
  /** Letters a search can be. */
  let searchLetters = $derived.by(() => {
    const chars = [...query.trim()];
    return chars.length > 0 && chars.length <= 2 && chars.every((ch) => /[\p{L}\p{N}]/u.test(ch))
      ? query.trim().toLocaleUpperCase()
      : null;
  });

  let sections = $derived(searching ? foundSections : tab === 'glyphs' ? glyphSections : emojiSections);
  let found = $derived(foundSections.reduce((n, s) => n + s.tiles.length, 0));
  let selected = $derived(
    look.emoji
      ? tileKey({ kind: 'emoji', id: look.emoji })
      : look.glyph !== 'initial'
        ? tileKey({ kind: 'glyph', id: look.glyph as Exclude<MarkGlyph, 'initial'> })
        : null,
  );

  // Each tab, and a search, keeps where its grid was.
  let gridKey = $derived(searching ? 'search' : tab);
  $effect.pre(() => {
    const key = gridKey;
    untrack(() => (scroll = places[key] ?? 0));
  });
  $effect(() => {
    places[untrack(() => gridKey)] = scroll;
  });

  function choose(next: SignTab): void {
    tab = next;
    keepTab(next);
    toneOpen = false;
  }

  function signOf(tile: Tile): MarkSign {
    return tile.kind === 'emoji'
      ? { glyph: 'initial', emoji: tile.id, letters: null }
      : { glyph: tile.id, emoji: null, letters: null };
  }

  function setTone(next: EmojiTone | null): void {
    tone = next;
    keepTone(next);
    toneOpen = false;
    // The chosen emoji takes it too, where it has tones.
    const id = look.emoji;
    const base = id && table?.byId.get(id.split('-')[0] ?? id);
    if (id && base && base.toned) onpick({ glyph: 'initial', emoji: inTone(id, next, true), letters: null });
  }

  // ---- Letters ----

  let typed = $state(untrack(() => look.letters ?? ''));
  let lettersOk = $derived.by(() => {
    const chars = [...typed.trim()];
    return chars.length === 0 || (chars.length <= 2 && chars.every((ch) => /[\p{L}\p{N}]/u.test(ch)));
  });
  let suggestions = $derived(suggestedLetters(name));
  const SIZES: Readonly<Record<MarkKind, readonly (44 | 40 | 26 | 24 | 20 | 18 | 16)[]>> = {
    account: [44, 26, 18, 16],
    project: [44, 26, 20, 16],
    browser: [40, 26, 24, 18],
  };

  function typeLetters(text: string): void {
    typed = text;
    const chars = [...text.trim()];
    if (chars.length === 0) onpick({ glyph: 'initial', emoji: null, letters: null });
    else if (lettersOk) onpick({ glyph: 'initial', emoji: null, letters: text.trim().toLocaleUpperCase() });
  }

  function pickLetters(letters: string): void {
    typed = letters;
    onpick({ glyph: 'initial', emoji: null, letters: letters.toLocaleUpperCase() });
  }

  const toneTile = (each: EmojiTone | null) => emojiUrl(each ? `waving_hand-${each}` : 'waving_hand', 64);

  const GLYPH_RAIL: readonly { id: string; icon: MarkGlyph }[] = [
    { id: 'recent', icon: 'clock' },
    { id: 'work', icon: 'briefcase' },
    { id: 'places', icon: 'house' },
    { id: 'nature', icon: 'leaf' },
    { id: 'tech', icon: 'cpu' },
    { id: 'objects', icon: 'gem' },
    { id: 'symbols', icon: 'star' },
  ];
  const EMOJI_RAIL: readonly { id: string; icon: MarkGlyph }[] = [
    { id: 'recent', icon: 'clock' },
    { id: 'smileys', icon: 'smile' },
    { id: 'people', icon: 'hand' },
    { id: 'animals', icon: 'paw-print' },
    { id: 'food', icon: 'coffee' },
    { id: 'travel', icon: 'car' },
    { id: 'activities', icon: 'trophy' },
    { id: 'objects', icon: 'lightbulb' },
    { id: 'symbols', icon: 'hash' },
    { id: 'flags', icon: 'flag' },
  ];
  let rail = $derived(
    (tab === 'glyphs' ? GLYPH_RAIL : EMOJI_RAIL).filter((r) =>
      sections.some((s) => s.id === r.id && s.tiles.length > 0),
    ),
  );
  const railLabel = (id: string): string =>
    id === 'recent'
      ? t('mark.group.recent')
      : tab === 'glyphs'
        ? glyphGroupName(t, id as (typeof GLYPH_GROUPS)[number]['id'])
        : emojiGroupName(t, id as Parameters<typeof emojiGroupName>[1]);
</script>

<Segmented
  label={t('mark.editor.kind')}
  value={tab}
  items={[
    { value: 'glyphs', label: t('mark.editor.glyphTab') },
    { value: 'emoji', label: t('mark.editor.emojiTab') },
    { value: 'letters', label: t('mark.editor.lettersTab') },
  ]}
  onchange={choose}
  class="flex w-full [&>*]:flex-1 [&>*]:justify-center"
  data-sign-tabs
/>

{#if tab === 'letters' && !searching}
  <div class="grid gap-2.5" data-letters-tab>
    <Field
      label={t('mark.editor.lettersField')}
      hint={t('mark.editor.lettersHint', { size: ONE_LETTER_UNDER })}
      error={lettersOk ? null : t('mark.editor.lettersBad')}
    >
      {#snippet children({ id, describedby, invalid })}
        <Input
          {id}
          value={typed}
          oninput={(e: Event) => typeLetters((e.currentTarget as HTMLInputElement).value)}
          aria-describedby={describedby}
          {invalid}
          maxlength={2}
          size="sm"
          placeholder={made}
          spellcheck={false}
          autocomplete="off"
          data-letters-field
        >
          {#snippet trailing()}
            <span class="pr-2 text-caption text-faint tabular-nums">{[...typed.trim()].length} / 2</span>
          {/snippet}
        </Input>
      {/snippet}
    </Field>
    {#if suggestions.length > 0}
      <div class="px-0.5 pt-1 text-label text-faint">{t('mark.editor.suggestions')}</div>
      <div class="grid grid-cols-6 gap-0.5">
        {#each suggestions as letters (letters)}
          {@const on =
            (look.letters ?? '') === letters.toLocaleUpperCase() && !look.emoji && look.glyph === 'initial'}
          <Pressable
            class={cn(
              'grid justify-items-center gap-0.5 rounded-md pt-[5px] pb-1.5 text-caption leading-4 text-muted over:bg-hover over:text-fg',
              on && 'font-semibold text-fg',
            )}
            aria-pressed={on}
            onclick={() => pickLetters(letters)}
            onpointerenter={() =>
              onhover({ glyph: 'initial', emoji: null, letters: letters.toLocaleUpperCase() })}
            onpointerleave={() => onhover(null)}
            data-letters-suggestion={letters}
          >
            <span
              class={cn('grid size-12 place-items-center', on && 'inset-ring-2 inset-ring-fg')}
              style:border-radius={kind === 'account' ? '999px' : '13px'}
            >
              <MarkOf
                {kind}
                look={{ ...look, glyph: 'initial', emoji: null, letters: letters.toLocaleUpperCase() }}
                {name}
                {made}
                size={40}
              />
            </span>
            <span>{letters}</span>
          </Pressable>
        {/each}
      </div>
    {/if}
    <div class="flex items-baseline gap-1.5 px-0.5 pt-1 text-label text-faint">
      <span>{t('mark.editor.sizes')}</span>
      <span class="text-caption">{SIZES[kind].join(' · ')}</span>
    </div>
    <div class="flex items-center gap-3.5 px-1.5">
      {#each SIZES[kind] as size (size)}
        <MarkOf {kind} {look} {name} {made} {size} />
      {/each}
    </div>
  </div>
{:else}
  <div class="relative flex items-center gap-1.5">
    <SearchField
      bind:value={query}
      placeholder={tab === 'glyphs'
        ? t('mark.editor.searchGlyphs', { count: glyphCount })
        : t('mark.editor.searchEmoji', { count: emojiCount.toLocaleString(i18n.locale) })}
      aria-label={t('mark.editor.searchLabel')}
      class="min-w-0 flex-1"
      oninput={() => grid?.top()}
      onclear={() => grid?.top()}
      data-sign-search
    />
    {#if tab === 'emoji'}
      <Pressable
        class={cn(
          'grid size-[30px] shrink-0 place-items-center rounded-sm border border-line-strong over:border-edge over:bg-selected',
          toneOpen && 'border-edge bg-selected',
        )}
        aria-label={`${t('mark.editor.tone')}: ${toneName(t, tone)}`}
        aria-expanded={toneOpen}
        {...tipProps({ text: t('mark.editor.tone') })}
        onclick={() => (toneOpen = !toneOpen)}
        data-tone-button
      >
        <img src={toneTile(tone)} alt="" width="18" height="18" draggable="false" />
      </Pressable>
      {#if toneOpen}
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape closes it, and only it) -->
        <div
          class="absolute top-[34px] right-0 z-sticky rounded-lg border border-line-strong p-1.5 shadow-pop surface-card"
          role="group"
          aria-label={t('mark.editor.tone')}
          onkeydown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            toneOpen = false;
          }}
          data-tone-menu
        >
          <div class="px-1 pb-1 text-label text-faint">{t('mark.editor.tone')}</div>
          <div class="flex gap-0.5">
            {#each [null, ...EMOJI_TONES] as each (each ?? 'default')}
              <Pressable
                class={cn(
                  'grid size-[38px] place-items-center rounded-md',
                  each === tone ? 'bg-selected inset-ring-[1.5px] inset-ring-fg' : 'over:bg-hover',
                )}
                aria-label={toneName(t, each)}
                aria-pressed={each === tone}
                {...tipProps({ text: toneName(t, each) })}
                onclick={() => setTone(each)}
                data-tone={each ?? 'default'}
              >
                <img src={toneTile(each)} alt="" width="26" height="26" draggable="false" />
              </Pressable>
            {/each}
          </div>
        </div>
      {/if}
    {/if}
  </div>

  {#if !searching}
    <div
      class={cn('flex border-b border-line pb-1.5', tab === 'glyphs' ? 'gap-1.5' : 'justify-between')}
      role="group"
      aria-label={t('mark.editor.groups')}
      data-sign-rail
    >
      {#each rail as item (item.id)}
        {@const Icon = GLYPH_ICONS[item.icon as Exclude<MarkGlyph, 'initial'>]}
        <Pressable
          class={cn(
            'grid h-7 w-8 place-items-center rounded-sm',
            active === item.id ? 'bg-selected text-fg' : 'text-faint over:bg-hover over:text-fg',
          )}
          aria-label={railLabel(item.id)}
          aria-current={active === item.id ? 'true' : undefined}
          {...tipProps({ text: railLabel(item.id) })}
          onclick={() => grid?.jump(item.id)}
          data-rail={item.id}
        >
          <Icon size={16} />
        </Pressable>
      {/each}
    </div>
  {/if}

  {#if tab === 'emoji' && !table && !searching}
    <p class="grid min-h-0 flex-1 place-items-center text-label text-faint" role="status">
      {failed ? t('mark.editor.unread') : t('mark.editor.loading')}
    </p>
  {:else if searching && found === 0 && !searchLetters}
    <p class="grid min-h-0 flex-1 place-items-center text-label text-faint" role="status">
      {t('mark.editor.nothing', { query: query.trim() })}
    </p>
  {:else}
    <div class="min-h-0 flex-1" bind:clientHeight={gridHeight}>
      {#key gridKey}
        <SignGrid
          bind:this={grid}
          bind:scroll
          bind:active
          {sections}
          {selected}
          height={gridHeight || 268}
          label={searching
            ? t('mark.editor.searchLabel')
            : tab === 'glyphs'
              ? t('mark.editor.glyphTab')
              : t('mark.editor.emojiTab')}
          onhover={(tile) => onhover(tile ? signOf(tile) : null)}
          onpick={(tile) => onpick(signOf(tile))}
        />
      {/key}
    </div>
  {/if}
  {#if searching && searchLetters}
    <div class="grid gap-1">
      <div class="px-0.5 text-label text-faint">{t('mark.editor.found.letters')}</div>
      <Pressable
        class="flex items-center gap-2.5 rounded-md px-1 py-0.5 text-left over:bg-hover"
        onclick={() => {
          pickLetters(searchLetters ?? '');
          choose('letters');
          query = '';
        }}
        onpointerenter={() => onhover({ glyph: 'initial', emoji: null, letters: searchLetters })}
        onpointerleave={() => onhover(null)}
        data-search-letters
      >
        <MarkOf
          {kind}
          look={{ ...look, glyph: 'initial', emoji: null, letters: searchLetters }}
          {name}
          {made}
          size={26}
        />
        <span class="text-label text-muted">{t('mark.editor.useLetters', { letters: searchLetters })}</span>
      </Pressable>
    </div>
  {/if}
{/if}
