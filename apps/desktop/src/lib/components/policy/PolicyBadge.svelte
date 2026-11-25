<script lang="ts">
  // The Policy badge (W2-12, docs/design/policy.md), in the status bar since W3-11 (brief 8.2;
  // it was in the title bar before): shown when settings turn features off for the open chat's
  // account and folder (or, on the home screen, for the account and folder a new chat would
  // use), or when managed settings may apply. Its popover lists each key and where it was
  // found. Read-only, and it never offers another account (C5).
  import Landmark from '@lucide/svelte/icons/landmark';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { keyNames, shown, tone } from '$lib/policy/model';
  import { accounts, app, layout, policy, settings } from '$lib/stores';
  import StatusButton from '../statusbar/StatusButton.svelte';
  import PolicyDetails from './PolicyDetails.svelte';

  const t = i18n.t;
  let chat = $derived(layout.chatId && layout.active.kind !== 'new' ? app.chat(layout.chatId) : undefined);
  let profileId = $derived(
    chat?.session.profileId ?? accounts.defaultView(settings.defaultProfile)?.profile.id ?? null,
  );
  let projectId = $derived(chat?.session.projectId ?? layout.projectId);
  $effect(() => {
    void policy.ensure(profileId, projectId);
  });
  let view = $derived(policy.view(profileId, projectId));
  let kind = $derived(view ? tone(view) : 'unknown');
  let label = $derived.by(() => {
    if (!view) return '';
    const keys = keyNames(view).join(', ');
    if (kind === 'blocked') return t('policy.badge.labelBlocked', { keys });
    return keys ? t('policy.badge.label', { keys }) : t('policy.badge.labelUnknown');
  });
</script>

{#if view && shown(view)}
  <Popover.Root>
    <Popover.Trigger>
      {#snippet child({ props })}
        <StatusButton
          {...props}
          aria-label={label}
          title={label}
          data-policy-badge={kind}
          tone={kind === 'blocked' ? 'error' : kind === 'limited' ? 'attention' : 'default'}
        >
          <Landmark class="size-3 shrink-0" aria-hidden="true" />
          <span>{t('policy.badge')}</span>
        </StatusButton>
      {/snippet}
    </Popover.Trigger>
    <Popover.Content side="top" align="end" class="w-[380px]">
      <PolicyDetails {view} intro={t('policy.intro.chat')} />
    </Popover.Content>
  </Popover.Root>
{/if}
