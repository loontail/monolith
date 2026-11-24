<script lang="ts">
  // Settings › Accounts › Folder rules (profiles.md 3.6, W3-04): new chats in a matching
  // folder start with the rule's account; "warn" says so above the composer when a chat
  // there runs under another account. The longest matching folder wins; a project's own
  // default and the composer's pick come first (`resolveAccount`). Rules are identities and
  // data terms, never capacity (C5): nothing here reads usage or limits.
  import Plus from '@lucide/svelte/icons/plus';
  import Trash from '@lucide/svelte/icons/trash-2';
  import { Button } from '$lib/components/ui/button/index.js';
  import { normalizePattern, ruleProblems, type PatternProblem } from '$lib/accounts/rules';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { FolderRule } from '$lib/runtime/types';
  import { accounts, settings } from '$lib/stores';
  import { cn } from '$lib/utils';
  import IconButton from '../IconButton.svelte';

  const t = i18n.t;
  const PROBLEM: Readonly<Record<PatternProblem, MessageKey>> = {
    empty: 'account.rules.problem.empty',
    tooLong: 'account.rules.problem.tooLong',
    notAbsolute: 'account.rules.problem.notAbsolute',
    badSegment: 'account.rules.problem.badSegment',
    badCharacter: 'account.rules.problem.badCharacter',
    badGlobstar: 'account.rules.problem.badGlobstar',
    wildcardRoot: 'account.rules.problem.wildcardRoot',
  };

  interface Row {
    key: number;
    pattern: string;
    profileId: string;
    warn: boolean;
  }

  let next = 0;
  const rowsOf = (rules: readonly FolderRule[]): Row[] =>
    rules.map((r) => ({ key: next++, pattern: r.pattern, profileId: r.profileId, warn: r.warn }));

  let rows = $state<Row[]>(rowsOf(accounts.settings.rules));
  /** The user edited the rows: a later load of the stored rules does not replace them. */
  let touched = $state(false);
  let saving = $state(false);
  let error = $state<string | null>(null);
  let saved = $state(false);

  /** Each row's problem: its pattern, or a folder another row names too. */
  let problems = $derived(
    ruleProblems(rows.map((r) => r.pattern)).map((p) =>
      p === null ? null : p === 'duplicate' ? t('account.rules.duplicate') : t(PROBLEM[p]),
    ),
  );
  let stored = $derived(JSON.stringify(accounts.settings.rules.map((r) => [r.pattern, r.profileId, r.warn])));
  $effect(() => {
    void stored;
    if (!touched) rows = rowsOf(accounts.settings.rules);
  });
  let dirty = $derived(JSON.stringify(rows.map((r) => [r.pattern.trim(), r.profileId, r.warn])) !== stored);
  let valid = $derived(problems.every((p) => p === null));
  // Accounts a rule can name: the live ones, plus a removed one a stored rule still names.
  let options = $derived(
    accounts.list.filter((v) => !v.removed || rows.some((r) => r.profileId === v.profile.id)),
  );

  function add(): void {
    const profileId =
      accounts.defaultView(settings.defaultProfile)?.profile.id ?? accounts.live[0]?.profile.id;
    if (!profileId) return;
    rows = [...rows, { key: next++, pattern: '', profileId, warn: false }];
    touched = true;
    saved = false;
  }

  function remove(key: number): void {
    rows = rows.filter((r) => r.key !== key);
    touched = true;
    saved = false;
  }

  async function save(): Promise<void> {
    if (!valid || saving) return;
    saving = true;
    error = null;
    try {
      const rules: FolderRule[] = rows.map((r) => {
        const n = normalizePattern(r.pattern);
        return { pattern: 'pattern' in n ? n.pattern : r.pattern, profileId: r.profileId, warn: r.warn };
      });
      const refused = await accounts.setRules(rules);
      if (refused)
        error = t('account.rules.error', { message: refused.message || refused.code || refused.kind });
      else {
        rows = rowsOf(accounts.settings.rules);
        touched = false;
        saved = true;
      }
    } finally {
      saving = false;
    }
  }

  const input =
    'h-8 min-w-0 rounded-md border border-border-strong bg-input px-2.5 text-[12.5px] text-foreground outline-none focus-visible:border-foreground/50';
</script>

<section class="mt-7" aria-labelledby="folder-rules-title" data-folder-rules>
  <div class="mb-2 flex items-center gap-3">
    <div class="min-w-0 flex-1">
      <h3 id="folder-rules-title" class="text-[14px] font-semibold text-foreground">
        {t('account.rules.title')}
      </h3>
      <p class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">{t('account.rules.body')}</p>
    </div>
    <Button size="sm" variant="outline" disabled={accounts.live.length === 0} onclick={add}>
      <Plus />{t('account.rules.add')}
    </Button>
  </div>

  {#if rows.length === 0}
    <p
      class="rounded-xl border border-dashed border-border-strong px-4 py-4 text-center text-[12.5px] text-muted-foreground"
    >
      {t('account.rules.empty')}
    </p>
  {:else}
    <ul class="divide-y divide-border overflow-hidden rounded-xl border border-border">
      {#each rows as row, i (row.key)}
        {@const problem = problems[i]}
        <li class="flex flex-col gap-1.5 px-3 py-2.5" data-rule-row>
          <div class="flex items-center gap-2">
            <input
              class={cn(input, 'flex-1 font-mono', problem && row.pattern !== '' && 'border-state-error/60')}
              aria-label={t('account.rules.folder')}
              aria-invalid={problem !== null}
              placeholder={t('account.rules.placeholder')}
              spellcheck="false"
              bind:value={row.pattern}
              oninput={() => ((touched = true), (saved = false))}
            />
            <span class="text-faint" aria-hidden="true">→</span>
            <select
              class={cn(input, 'w-40 pr-7')}
              aria-label={t('account.rules.account')}
              bind:value={row.profileId}
              onchange={() => ((touched = true), (saved = false))}
            >
              {#each options as view (view.profile.id)}
                <option value={view.profile.id}>
                  {view.removed
                    ? t('account.rules.removed', { label: view.profile.label })
                    : view.profile.label}
                </option>
              {/each}
            </select>
            <IconButton label={t('account.rules.remove', { n: i + 1 })} onclick={() => remove(row.key)}>
              <Trash />
            </IconButton>
          </div>
          <div class="flex items-center gap-3">
            <label class="flex items-center gap-2 text-[12px] text-body">
              <input
                type="checkbox"
                class="size-3.5 accent-foreground"
                bind:checked={row.warn}
                onchange={() => ((touched = true), (saved = false))}
              />
              {t('account.rules.warn')}
            </label>
            {#if problem && row.pattern !== ''}
              <span class="text-[12px] text-state-error" role="status">{problem}</span>
            {/if}
          </div>
        </li>
      {/each}
    </ul>
  {/if}
  <p class="mt-2 text-[12px] text-faint">{t('account.rules.help')}</p>
  {#if error}<p class="mt-2 text-[12px] text-state-error" role="alert">{error}</p>{/if}
  {#if rows.length > 0 || dirty}
    <div class="mt-3 flex items-center gap-3">
      <Button size="sm" disabled={!dirty || !valid || saving} onclick={() => void save()}>
        {t('account.rules.save')}
      </Button>
      {#if saved && !dirty}<span class="text-[12px] text-muted-foreground" role="status">
          {t('account.rules.saved')}
        </span>{/if}
    </div>
  {/if}
</section>
