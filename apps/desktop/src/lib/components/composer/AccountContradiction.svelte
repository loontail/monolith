<script lang="ts">
  // The line above the home composer when the draft's account goes against what the project
  // asks for: its own default, or a folder rule with "warn" (profiles.md 3.2). It does not
  // block: Send still starts the chat under the picked account. Both buttons only change
  // this draft's pick, on the user's click. It is about identity and data terms, never
  // about usage or limits (C5).
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { Button } from '$lib/components/ui/button/index.js';
  import type { AccountReason } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';

  let {
    project,
    picked,
    expected,
    reason,
    onUse,
    onKeep,
  }: {
    project: string;
    picked: string;
    expected: string;
    reason: AccountReason;
    onUse: () => void;
    onKeep: () => void;
  } = $props();
  const t = i18n.t;
</script>

<div
  class="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-state-attention/35 bg-card px-3.5 py-2.5"
  role="status"
  data-account-contradiction
>
  <TriangleAlert class="size-4 shrink-0 text-state-attention" aria-hidden="true" />
  <p class="min-w-0 flex-1 text-[12.5px] leading-5 text-body">
    {reason.kind === 'rule'
      ? t('account.contradiction.rule', { project, expected, picked, pattern: reason.rule.pattern })
      : t('account.contradiction.project', { project, expected, picked })}
  </p>
  <span class="flex shrink-0 gap-2">
    <Button size="sm" variant="outline" onclick={onUse}>
      {t('account.contradiction.use', { account: expected })}
    </Button>
    <Button size="sm" variant="ghost" onclick={onKeep}>
      {t('account.contradiction.keep', { account: picked })}
    </Button>
  </span>
</div>
