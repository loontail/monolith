<script lang="ts">
  // The title bar's Policy badge (W2-12, docs/design/policy.md): shown when settings turn
  // features off for the open chat's account and folder (or, on the home screen, for the
  // account and folder a new chat would use), or when managed settings may apply. Its
  // popover lists each key and where it was found. Read-only, and it never offers another
  // account (C5).
  import Landmark from '@lucide/svelte/icons/landmark';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { composerProject, defaultProfile } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';
  import { keyNames, shown, tone } from '$lib/policy/model';
  import { app, policy, settings, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import PolicyDetails from './PolicyDetails.svelte';

  const t = i18n.t;
  let chat = $derived(ui.chatId ? app.chat(ui.chatId) : undefined);
  let profileId = $derived(
    chat?.session.profileId ?? defaultProfile(app.profiles, settings.defaultProfile)?.id ?? null,
  );
  let projectId = $derived(
    chat?.session.projectId ?? composerProject(app.projects, app.sessions, ui.composerProjectId)?.id ?? null,
  );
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
        <button
          type="button"
          {...props}
          aria-label={label}
          title={label}
          data-policy-badge={kind}
          class={cn(
            'mr-1 flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] transition-colors duration-150 hover:bg-hover aria-expanded:bg-hover',
            kind === 'blocked' && 'border-state-error/40 text-state-error',
            kind === 'limited' && 'border-state-attention/40 text-state-attention',
            kind === 'unknown' && 'border-border-strong text-muted-foreground',
          )}
        >
          <Landmark class="size-3.5 shrink-0" />
          <span>{t('policy.badge')}</span>
        </button>
      {/snippet}
    </Popover.Trigger>
    <Popover.Content align="end" class="w-[380px]">
      <PolicyDetails {view} intro={t('policy.intro.chat')} />
    </Popover.Content>
  </Popover.Root>
{/if}
