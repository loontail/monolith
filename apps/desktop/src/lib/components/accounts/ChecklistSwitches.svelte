<script lang="ts">
  // Settings › Accounts › "Show Claude's checklist" (W3-01c; decision D7 (3), L17): one
  // switch per account, off by default. While it is on, that account's chats start with
  // Claude's task tools (`CLAUDE_CODE_ENABLE_TODO_TOOLS=1` in each chat's generated
  // `--settings` env), and the Activity tab shows the checklist. A change applies when a
  // chat starts next; running chats keep what they started with. Only the user's click sets
  // it (`profile_set_feature`).
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileView } from '$lib/runtime/types';
  import { accounts } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ProfileAvatar from '../ProfileAvatar.svelte';

  const t = i18n.t;
  let list = $derived(accounts.list.filter((v) => !v.removed));
  let saving = $state<string | null>(null);

  async function toggle(view: ProfileView): Promise<void> {
    if (saving) return;
    saving = view.profile.id;
    try {
      await accounts.setFeature(view.profile.id, 'checklist', !view.features.checklist);
    } finally {
      saving = null;
    }
  }
</script>

{#if list.length > 0}
  <section class="mt-6" aria-labelledby="checklist-setting-title" data-setting="checklist">
    <h3 id="checklist-setting-title" class="text-[13px] font-medium text-foreground">
      {t('account.checklist.title')}
    </h3>
    <p id="checklist-setting-body" class="mt-0.5 mb-2.5 text-[12.5px] leading-5 text-muted-foreground">
      {t('account.checklist.body')}
    </p>
    <ul class="divide-y divide-border overflow-hidden rounded-xl border border-border">
      {#each list as view (view.profile.id)}
        {@const on = view.features.checklist}
        <li class="flex items-center gap-3 py-2 pr-3 pl-3.5" data-checklist-account={view.profile.id}>
          <ProfileAvatar label={view.profile.label} color={view.profile.color} size={22} />
          <span class="min-w-0 flex-1 truncate text-[13px] text-foreground">{view.profile.label}</span>
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={t('account.checklist.switch', { label: view.profile.label })}
            aria-describedby="checklist-setting-body"
            disabled={saving !== null}
            class={cn(
              'flex h-5 w-9 shrink-0 items-center rounded-full border p-px transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50',
              on ? 'border-foreground bg-foreground' : 'border-border-strong bg-transparent',
            )}
            onclick={() => void toggle(view)}
          >
            <span
              class={cn(
                'size-4 rounded-full transition-transform duration-150',
                on ? 'translate-x-4 bg-background' : 'bg-muted-foreground',
              )}
            ></span>
          </button>
        </li>
      {/each}
    </ul>
  </section>
{/if}
