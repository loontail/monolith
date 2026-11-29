<script lang="ts">
  // The chat's own account at the head of its menu: who answers, its plan and e-mail where they are
  // known, and how much of its own limits and its models' is used, each window by its name, with
  // when it resets in words ("until 21:00" while it is reached, "resets Sat"; the whole sentence is
  // its tooltip), and when the figures came. Only this account's figures stand here; the other
  // accounts' rows say a word at most, so the menu never compares what is left (hard constraint 5).
  // Choosing the card opens the account's page in Settings; a removed account has no page there,
  // and its card only shows.
  import { cardFoot, cardWindows, LOW } from '$lib/accounts/limits';
  import { conditionOf } from '$lib/accounts/state.svelte';
  import { fullText, Menu, ProgressBar, Spinner, Tip, type MenuCardLead } from '$lib/components/ui';
  import { Settings } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileView } from '$lib/runtime/types';
  import { limits, ui } from '$lib/stores';
  import AccountMark from './AccountMark.svelte';

  let { view }: { view: ProfileView } = $props();

  const t = i18n.t;
  let condition = $derived(conditionOf(view));
  /** What keeps it from answering, in place of its plan and e-mail. */
  let state = $derived(
    condition.kind === 'removed' ||
      condition.kind === 'signedOut' ||
      condition.kind === 'signingIn' ||
      condition.kind === 'program'
      ? condition
      : null,
  );
  let about = $derived([view.plan?.label, view.email].filter((part) => part).join(' · '));
  let record = $derived(state === null ? limits.of(view.profile.id) : null);
  let windows = $derived(record ? cardWindows(record, limits.now, t) : []);
  let foot = $derived(record ? cardFoot(record, limits.now, t) : null);
  let lead = $derived<MenuCardLead>(
    view.removed
      ? {}
      : {
          label: t('account.settings'),
          icon: Settings,
          onselect: () => ui.openSettings('aiAccounts', { account: view.profile.id }),
        },
  );
</script>

<Menu.Card {...lead} data-account-card={view.profile.id}>
  {#snippet head()}
    <AccountMark account={view} size={34} />
    <span class="grid min-w-0 flex-1">
      <span class="truncate font-semibold">{view.profile.label}</span>
      {#if state}
        <span
          class={[
            'flex min-w-0 items-center gap-1.5 text-label',
            state.kind === 'removed' || state.kind === 'signingIn' ? 'text-muted' : 'text-attention',
          ]}
          data-account-state={state.kind}
        >
          {#if state.kind === 'signingIn'}<Spinner />{/if}
          <span class="truncate">{state.text}</span>
        </span>
      {:else if about}
        <span class="truncate text-label text-muted" use:fullText data-account-about>{about}</span>
      {/if}
    </span>
  {/snippet}
  {#if windows.length > 0}
    <!-- The whole width of the card: a name ("Week, Fable"), its bar, its figure, its reset. -->
    <span
      class="grid grid-cols-[76px_minmax(0,1fr)_36px_72px] items-center gap-x-2.5 gap-y-[7px] text-caption tabular-nums"
      data-account-limits
    >
      {#each windows as w (w.id)}
        <span class="truncate text-muted" use:fullText>{w.label}</span>
        <ProgressBar
          value={w.percent ?? 0}
          tone={(w.percent ?? 0) > LOW ? 'attention' : 'muted'}
          width="full"
          on="selected"
          label={w.label}
        />
        <span class="text-right font-semibold">{w.value}</span>
        <!-- A few words to see, the whole sentence to hear and in its tooltip. -->
        <Tip text={w.resetsText ?? ''}>
          {#snippet children({ props })}
            <span
              {...props}
              class={['truncate', w.reached ? 'text-attention' : 'text-faint']}
              data-limit-resets={w.reached ? 'until' : 'resets'}
            >
              <span aria-hidden="true">{w.resets ?? ''}</span>
              {#if w.resetsText}<span class="sr-only">{w.resetsText}</span>{/if}
            </span>
          {/snippet}
        </Tip>
      {/each}
    </span>
    {#if foot}<span class="text-caption text-faint" data-account-limits-foot>{foot}</span>{/if}
  {/if}
</Menu.Card>
