<script lang="ts">
  import type { Snippet } from 'svelte';
  // From your integrations, in Add a remote: a search over what the integration chosen beside it holds,
  // and under them, in a card, the repository a remote was forked from first, then every repository
  // with its host's mark, who may see it and when it changed. One that is a remote here already says so
  // and is not picked. What a host could not list says why, with what to do; a list a host cut is
  // searched there for what is typed once typing rests, and again on a click. An integration that
  // cannot list says why in the card's place. Clone a repository lists all of a profile's integrations
  // at once: without `onsource` there is no menu.
  import {
    Button,
    CutText,
    HostLogo,
    IconButton,
    Pressable,
    SearchField,
    Spinner,
    Tag,
  } from '@monolith/design-system';
  import { Building2, Check, Lock, RotateCw } from '@monolith/design-system/icons';
  import { shortAge } from '$lib/age';
  import { visibleText } from '@monolith/design-system/visibleText';
  import type { Listed, Source } from '$lib/git/addRemote';
  import type { AddRemote } from '$lib/git/addRemote.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';
  import SourceMenu from './SourceMenu.svelte';

  interface Props {
    model: AddRemote;
    source: Source;
    text: string;
    picked: string | null;
    /** The remote here that is this repository already. */
    takenBy: (listed: Listed) => string | null;
    now: number;
    ontext: (text: string) => void;
    onpick: (listed: Listed) => void;
    /** Where the menu beside the search picks the integration and owner listed; none without it. */
    onsource?: (source: Source) => void;
    onconnect?: () => void;
    onsettings: () => void;
    /** Why the integration chosen lists nothing (its sign-in ended), in the card's place. */
    blocked?: Snippet;
  }

  let {
    model,
    source,
    text,
    picked,
    takenBy,
    now,
    ontext,
    onpick,
    onsource,
    onconnect,
    onsettings,
    blocked,
  }: Props = $props();
  const t = i18n.t;

  let shown = $derived(model.shown(source, text));
  let suggested = $derived(model.suggested(source, text));
  let rest = $derived(suggested ? shown.filter((l) => l.key !== suggested?.key) : shown);
  let total = $derived(model.shown(source, '').length);
  let reading = $derived(model.reading(source));
  let loading = $derived(reading.length > 0);
  let cut = $derived(text.trim() === '' ? [] : model.cut(source));
  let skipped = $derived(model.skipped(source));

  $effect(() => model.typed(source, text));

  function refresh() {
    const hosts =
      source.kind === 'host' ? model.ready.filter((h) => h.hostId === source.hostId) : model.ready;
    for (const h of hosts) void model.load(h.hostId, true);
  }

  const word = (listed: Listed) => (listed.host.login ? listed.host.login : listed.host.name);
</script>

<!-- 6 px over the list. The rows' marks and names stand on the field's glyph and words: 12 and 36 px
     from the edge. -->
<div class="mb-1.5 flex shrink-0 items-center gap-2">
  <SearchField
    bind:value={() => text, ontext}
    placeholder={total > 1
      ? t('git.addRemote.searchN', { n: total })
      : t(total === 1 ? 'git.addRemote.searchOne' : 'git.addRemote.search')}
    class="min-w-0 flex-1"
    data-remote-search
  />
  {#if onsource && onconnect}<SourceMenu {model} {source} {onsource} {onconnect} />{/if}
  <IconButton
    icon={RotateCw}
    label={t('git.addRemote.refresh')}
    size="sm"
    disabled={loading}
    onclick={refresh}
  />
</div>

{#if blocked}
  {@render blocked()}
{:else}
  <!-- A list as a menu is: its rows 8 px in from its border, as its notices are, its foot 8 under the
       last; a picked one is a plate 6 round, as a menu's row, too far in for the border's corner to
       bend it. Its heads are a menu's, 22 high and quiet, 8 under its border or 12 under the rows
       before them; their words, the rows' icons and the notices' stand on one line, 18 px in. -->
  <div class="min-h-0 flex-1 overflow-y-auto rounded-md border border-line pb-inset" data-remote-list>
    {#if suggested}
      <div
        class="flex h-row-label items-end px-glyph pb-1 text-caption leading-line text-muted first:mt-inset not-first:mt-groups"
      >
        {t('git.addRemote.suggested')}
      </div>
      {@render row(
        suggested,
        t('git.addRemote.parentOf', {
          remote: visibleText(model.parent?.remote ?? ''),
          fork: visibleText(model.parent?.fork ?? ''),
        }),
      )}
    {/if}
    {#if rest.length > 0}
      {#if suggested || (source.kind === 'all' && onsource)}
        <div
          class="flex h-row-label items-end px-glyph pb-1 text-caption leading-line text-muted first:mt-inset not-first:mt-groups"
        >
          {t('git.addRemote.onIntegrations')}
        </div>
      {/if}
      {#each rest as listed (listed.key)}
        {@render row(listed, null)}
      {/each}
    {:else if !suggested && !loading && skipped.length === 0}
      <p class="px-3 py-6 text-center text-label text-faint">
        {text.trim() === ''
          ? model.ready.length === 0
            ? t('git.addRemote.noHosts')
            : t('git.addRemote.empty')
          : t('git.addRemote.none', { text: visibleText(text.trim()) })}
      </p>
    {/if}
    {#each reading as host (host.hostId)}
      <div class="flex items-center gap-2 px-glyph py-2 text-label text-faint" role="status">
        <Spinner size={12} />
        {t('git.addRemote.reading', { login: visibleText(host.login), host: host.name })}
      </div>
    {/each}
    {#each cut as host (host.hostId)}
      {@const searching = model.searches.get(host.hostId)}
      <div
        class="mx-inset mt-inset flex items-center gap-2 rounded-sm bg-info-soft px-row-x py-2 text-label text-muted"
      >
        <HostLogo kind={host.kind} size={14} />
        <span class="min-w-0 flex-1">
          {t('git.addRemote.cut', { login: visibleText(host.login), host: host.name })}
        </span>
        <Button
          variant="link"
          size="sm"
          busy={searching?.list.state === 'loading' && searching.text === text.trim()}
          onclick={() => void model.search(host.hostId, text.trim())}
          data-remote-search-host={host.hostId}
        >
          {t('git.addRemote.searchHost', { host: host.name, text: visibleText(text.trim()) })}
        </Button>
      </div>
    {/each}
    {#each skipped as { host, list } (host.hostId)}
      <div
        class="mx-inset mt-inset mb-0.5 flex items-center gap-2 rounded-sm bg-attention-soft px-row-x py-2 text-label text-attention"
        data-remote-skipped={host.hostId}
      >
        <HostLogo kind={host.kind} size={14} />
        <span class="min-w-0 flex-1">
          {#if host.access === 'signedOut' || (list?.state === 'failed' && list.code === 'unauthorized')}
            {t('git.addRemote.skipExpired', { login: visibleText(host.login), host: host.name })}
          {:else if list?.state === 'failed'}
            {t('git.addRemote.skipFailed', {
              login: visibleText(host.login),
              host: host.name,
              reason: visibleText(list.message),
            })}
          {/if}
        </span>
        {#if host.access === 'signedOut' || (list?.state === 'failed' && list.code === 'unauthorized')}
          <Button variant="link" size="sm" onclick={onsettings}>{t('git.addRemote.openSettings')}</Button>
        {:else}
          <Button variant="link" size="sm" onclick={() => void model.load(host.hostId, true)}>
            {t('git.addRemote.retry')}
          </Button>
        {/if}
      </div>
    {/each}
  </div>
{/if}

{#snippet row(listed: Listed, said: string | null)}
  {@const remote = takenBy(listed)}
  {@const on = picked === listed.key && remote === null}
  {@const repo = listed.repo}
  {@const detail =
    said ||
    (remote !== null
      ? t('git.addRemote.already', { remote: visibleText(remote) })
      : repo.description
        ? visibleText(repo.description)
        : t('git.addRemote.where', { login: visibleText(word(listed)), host: listed.host.name }))}
  <Pressable
    class={cn(
      'mx-inset flex min-h-row-2 w-[calc(100%-2*var(--space-inset))] min-w-0 items-center gap-icon rounded-sm ps-row-x pe-row-end py-1 text-left text-row first:mt-inset focus-inset row-press',
      on ? 'row-chosen' : remote === null && 'over:bg-hover',
    )}
    pressed={on}
    why={remote === null ? undefined : t('git.addRemote.already', { remote: visibleText(remote) })}
    onclick={() => onpick(listed)}
    data-remote-repo={listed.key}
  >
    <span class={cn('flex shrink-0', remote !== null && 'grayscale')}>
      <HostLogo kind={listed.host.kind} size={14} />
    </span>
    <!-- Lines of whole pixels (20 and the caption's 18), so every row stands on them in its 48. -->
    <span class={cn('grid min-w-0 flex-1', remote !== null && 'disabled-ink')}>
      <span class="flex min-w-0 items-center gap-1.5 leading-name">
        <!-- The owner gives way before the repository's name does, at its start, as a path does. -->
        <span class="flex min-w-0">
          <CutText text="{visibleText(repo.owner)}/" at="start" class="text-muted" />
          <CutText text={visibleText(repo.name)} class="max-w-full shrink-0 font-semibold" />
        </span>
        {#if repo.visibility === 'private'}
          <Lock size={12} class="shrink-0 text-faint" aria-label={t('git.addRemote.private')} />
        {:else if repo.visibility === 'internal'}
          <Building2 size={12} class="shrink-0 text-faint" aria-label={t('git.addRemote.internal')} />
        {/if}
      </span>
      <CutText text={detail} tip={remote === null} class="text-caption text-faint" />
    </span>
    {#if repo.fork}<Tag text={t('git.addRemote.fork')} tone="muted" />{/if}
    {#if remote !== null}<Tag text={visibleText(remote)} />{/if}
    {#if repo.pushed > 0}
      <span class="shrink-0 text-label text-faint tabular-nums">{shortAge(repo.pushed, now)}</span>
    {/if}
    {#if on}<Check size={16} class="shrink-0 text-fg" />{:else}<span class="w-4 shrink-0"></span>{/if}
  </Pressable>
{/snippet}
