<script lang="ts">
  // The Permissions view (W3-07; docs/design/permissions.md; cli-features B8): the rules this
  // chat's Claude Code applies, as `list_permission_rules` reported them, grouped Allow, Ask
  // and Deny, each by where the rule comes from, and the folders of its permission scope.
  // Shared by the panel's Permissions tab and Settings › Permissions.
  //
  // Read-only (roadmap L2): no control here changes a rule. Organization and session rules
  // say why (managed, until Claude Code restarts); file rules name their file. The owner
  // reads on open (`trackPermissionReads`); Refresh is the user's click. Every rule and path
  // shows through VisibleText: they are verbatim and may hold hidden characters.
  import FileText from '@lucide/svelte/icons/file-text';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import Hourglass from '@lucide/svelte/icons/hourglass';
  import Info from '@lucide/svelte/icons/info';
  import ListFilter from '@lucide/svelte/icons/list-filter';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Lock from '@lucide/svelte/icons/lock';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import X from '@lucide/svelte/icons/x';
  import { formatWhen } from '$lib/chat/usage';
  import { i18n } from '$lib/i18n/index.svelte';
  import {
    BEHAVIOR_LABELS,
    folderRows,
    readingParts,
    ruleCounts,
    ruleSections,
    ruleWhere,
    SOURCE_FILES,
    SOURCE_LABELS,
    WHERE_LABELS,
    type RuleGroup,
  } from '$lib/permissions/model';
  import type { PermissionReads } from '$lib/permissions/reads';
  import { permissions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';
  import VisibleText from '../cards/VisibleText.svelte';
  import { processReady } from '../extensions/mcpReads.svelte';

  let {
    session,
    reads,
    wide = false,
  }: { session: LiveSession | undefined; reads: PermissionReads; wide?: boolean } = $props();
  const t = i18n.t;

  let entry = $derived(permissions.of(session?.id));
  let rules = $derived(entry.rules);
  let ready = $derived(processReady(session));
  let sections = $derived(ruleSections(rules, permissions.filter));
  let counts = $derived(ruleCounts(rules, permissions.filter));
  let folders = $derived(folderRows(rules, session?.options.addDirs ?? []));
  let now = $state(Date.now());
  $effect(() => {
    if (rules) now = Date.now();
  });

  function sourceName(source: string): string {
    const key = SOURCE_LABELS[source];
    return key ? t(key) : t('permissions.source.other', { source });
  }

  function whereText(group: RuleGroup): string {
    const first = group.rules[0];
    if (!first) return '';
    const where = ruleWhere(first);
    if (where === 'file') {
      const file = SOURCE_FILES[group.source];
      return file ? t('permissions.where.file', { file: t(file) }) : t('permissions.where.fileUnknown');
    }
    return t(WHERE_LABELS[where]);
  }

  function folderSource(source: string | null): string {
    if (source === null) return t('permissions.folders.nextStart');
    if (source === 'cliArg') return t('permissions.folders.source.cliArg');
    if (source === 'session') return t('permissions.folders.source.session');
    return t('permissions.folders.source.other', { source: sourceName(source) });
  }
</script>

<div class={cn('flex flex-col gap-3', wide ? '' : 'px-4 py-3.5')} data-permissions-view>
  <div class="flex items-center gap-2">
    <p class="min-w-0 flex-1 truncate text-[11.5px] text-faint" data-permissions-read-at>
      {#if entry.loading && !rules}
        {t('permissions.loading')}
      {:else if rules}
        {t('permissions.readAt', { time: formatWhen(rules.readAt, now) })}
      {/if}
    </p>
    <button
      type="button"
      class="flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 text-[12px] text-body transition-colors duration-150 hover:bg-hover hover:text-foreground disabled:opacity-50"
      disabled={!ready || entry.loading}
      title={t('permissions.refresh.hint')}
      data-permissions-refresh
      onclick={() => reads.refresh()}
    >
      {#if entry.loading}<LoaderCircle class="size-3.5 animate-spin" />{:else}<RefreshCw
          class="size-3.5"
        />{/if}
      {t('permissions.refresh')}
    </button>
  </div>

  {#if !ready}
    <p
      class="flex items-start gap-1.5 text-[12px] leading-[18px] text-muted-foreground"
      data-permissions-note="notRunning"
    >
      <Info class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />{t('permissions.notRunning')}
    </p>
  {/if}
  {#if entry.error}
    <p class="text-[12px] leading-[18px] text-state-error select-text" role="alert" data-permissions-error>
      {t('permissions.error', { message: entry.error.message })}
    </p>
  {/if}

  {#if rules}
    <label class="relative flex items-center">
      <ListFilter class="pointer-events-none absolute left-2.5 size-3.5 text-faint" aria-hidden="true" />
      <input
        class="h-8 w-full min-w-0 rounded-md border border-border-strong bg-input pr-8 pl-8 text-[12.5px] text-foreground outline-none placeholder:text-faint focus-visible:border-foreground/50"
        aria-label={t('permissions.filter.label')}
        placeholder={t('permissions.filter.placeholder')}
        spellcheck="false"
        autocomplete="off"
        data-permissions-filter
        bind:value={permissions.filter}
      />
      {#if permissions.filter}
        <button
          type="button"
          class="absolute right-1 grid size-6 place-items-center rounded text-faint hover:bg-hover hover:text-foreground"
          aria-label={t('permissions.filter.clear')}
          onclick={() => (permissions.filter = '')}
        >
          <X class="size-3.5" />
        </button>
      {/if}
    </label>
    {#if permissions.filter.trim()}
      <p class="-mt-1.5 text-[11.5px] text-faint" data-permissions-matching>
        {t('permissions.filter.shown', { shown: counts.shown, total: counts.total })}
      </p>
    {/if}

    {#if rules.managedOnly}
      <p
        class="flex items-start gap-1.5 rounded-md border border-state-attention/35 bg-state-attention/[0.06] px-2.5 py-2 text-[12px] leading-[18px] text-body"
        role="note"
        data-permissions-note="managedOnly"
      >
        <Lock class="mt-0.5 size-3.5 shrink-0 text-state-attention" aria-hidden="true" />
        {t('permissions.managedOnly')}
      </p>
    {/if}
    {#if rules.withheld}
      <p class="flex items-start gap-1.5 text-[11.5px] leading-4 text-faint" data-permissions-note="withheld">
        <Info class="mt-px size-3 shrink-0" aria-hidden="true" />{t('permissions.withheld')}
      </p>
    {/if}
    {#if rules.truncated}
      <p
        class="flex items-start gap-1.5 text-[11.5px] leading-4 text-faint"
        data-permissions-note="truncated"
      >
        <Info class="mt-px size-3 shrink-0" aria-hidden="true" />{t('permissions.truncated')}
      </p>
    {/if}

    {#if rules.errors.length > 0}
      <section class="rounded-md border border-state-error/30 px-2.5 py-2" data-permissions-errors>
        <h3 class="flex items-center gap-1.5 text-[12px] font-medium text-state-error">
          <TriangleAlert class="size-3.5 shrink-0" aria-hidden="true" />{t('permissions.errors.title')}
        </h3>
        <p class="mt-0.5 text-[11.5px] leading-4 text-muted-foreground">{t('permissions.errors.body')}</p>
        <ul class="mt-1.5 flex flex-col gap-1.5">
          {#each rules.errors as e, i (i)}
            <li class="text-[12px] leading-[17px] break-words select-text">
              {#if e.file}
                <span class="font-mono text-[11.5px] break-all text-body"><VisibleText text={e.file} /></span>
              {:else}
                <span class="text-body">{t('permissions.errors.unknownFile')}</span>
              {/if}
              <span class="text-faint"> · {e.path ? e.path : t('permissions.errors.wholeFile')}</span>
              <span class="block text-muted-foreground"><VisibleText text={e.message} /></span>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#each sections as section (section.behavior)}
      <section data-permissions-behavior={section.behavior}>
        <h3 class="eyebrow mb-0.5 flex items-baseline gap-2 text-faint">
          {t(BEHAVIOR_LABELS[section.behavior])}
          <span class="font-normal tracking-normal normal-case tabular-nums">{section.count}</span>
        </h3>
        <p class="mb-1.5 text-[11.5px] leading-4 text-faint">
          {t(`permissions.behavior.${section.behavior}.hint`)}
        </p>
        {#if section.groups.length === 0}
          <p class="text-[12.5px] text-muted-foreground">
            {permissions.filter.trim() && counts.total > 0
              ? t('permissions.noneMatch')
              : t('permissions.none')}
          </p>
        {:else}
          <div class="flex flex-col gap-2">
            {#each section.groups as group (group.source)}
              {@const where = group.rules[0] ? ruleWhere(group.rules[0]) : 'other'}
              <div
                class="rounded-md border border-border bg-card"
                data-permissions-group={group.source}
                data-where={where}
              >
                <div class="flex items-start gap-1.5 border-b border-border px-2.5 py-1.5">
                  {#if where === 'session'}
                    <Hourglass class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  {:else if where === 'file'}
                    <FileText class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  {:else}
                    <Lock
                      class={cn(
                        'mt-0.5 size-3.5 shrink-0',
                        where === 'managed' ? 'text-state-attention' : 'text-muted-foreground',
                      )}
                      aria-label={t('permissions.readOnly')}
                    />
                  {/if}
                  <span class={cn('flex min-w-0 flex-1', wide ? 'items-baseline gap-2' : 'flex-col')}>
                    <span class="min-w-0 text-[12px] leading-[18px] font-medium text-body">
                      {sourceName(group.source)}
                    </span>
                    <span
                      class={cn(
                        'min-w-0 text-[11.5px] leading-4 break-words text-faint',
                        wide && 'flex-1 text-right',
                      )}
                      data-permissions-where
                    >
                      {whereText(group)}
                    </span>
                  </span>
                </div>
                <ul class="flex flex-col divide-y divide-border">
                  {#each group.rules as rule, i (i)}
                    <li class={cn('px-2.5 py-1.5', rule.notInEffect && 'opacity-60')} data-permission-rule>
                      <div class="flex items-baseline gap-2">
                        <code
                          class="min-w-0 flex-1 font-mono text-[12px] leading-[18px] break-all text-foreground select-text"
                        >
                          <VisibleText text={rule.rule} />
                        </code>
                        {#if rule.notInEffect}
                          <span
                            class="shrink-0 rounded-full border border-border-strong px-1.5 text-[10.5px] leading-4 text-muted-foreground"
                            title={t('permissions.notInEffect.hint')}
                            data-not-in-effect
                          >
                            {t('permissions.notInEffect')}
                          </span>
                        {/if}
                      </div>
                      {#if rule.description}
                        {@const reading = readingParts(rule.description)}
                        <p class="text-[11.5px] leading-4 text-muted-foreground" data-rule-reading>
                          {reading.before}{#if reading.own}<strong class="font-semibold text-body">
                              <VisibleText text={reading.own} />
                            </strong>{/if}{reading.after}
                        </p>
                      {/if}
                    </li>
                  {/each}
                </ul>
              </div>
            {/each}
          </div>
        {/if}
      </section>
    {/each}
  {/if}

  {#if rules || folders.length > 0}
    <section data-permissions-folders>
      <h3 class="eyebrow mb-0.5 text-faint">{t('permissions.folders.title')}</h3>
      <p class="mb-1.5 text-[11.5px] leading-4 text-faint">{t('permissions.folders.body')}</p>
      <ul class="flex flex-col gap-1">
        {#if rules?.originalCwd}
          <li
            class="flex items-start gap-2 rounded-md border border-border px-2.5 py-1.5"
            data-folder-row="cwd"
          >
            <FolderOpen class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="min-w-0 flex-1">
              <span class="block font-mono text-[12px] break-all text-body select-text">
                <VisibleText text={rules.originalCwd} />
              </span>
              <span class="text-[11px] text-faint">{t('permissions.folders.cwd')}</span>
            </span>
          </li>
        {/if}
        {#each folders as folder (folder.path)}
          <li
            class="flex items-start gap-2 rounded-md border border-border px-2.5 py-1.5"
            data-folder-row={folder.source ?? 'nextStart'}
          >
            <FolderOpen class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="min-w-0 flex-1">
              <span class="block font-mono text-[12px] break-all text-body select-text">
                <VisibleText text={folder.path} />
              </span>
              <span class="text-[11px] text-faint">{folderSource(folder.source)}</span>
            </span>
          </li>
        {/each}
        {#if folders.length === 0}
          <li class="text-[12.5px] text-muted-foreground">{t('permissions.folders.none')}</li>
        {/if}
      </ul>
    </section>
  {/if}

  {#if rules}
    <p class="border-t border-border pt-2.5 text-[11.5px] leading-4 text-faint" data-permissions-footnote>
      {t('permissions.footnote')}
    </p>
  {/if}
</div>
