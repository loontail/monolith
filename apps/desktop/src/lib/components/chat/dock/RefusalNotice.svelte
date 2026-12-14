<script lang="ts">
  // A start or a send that was refused: one line, at most one
  // action, which runs only on its click. Nothing typed is lost: text and files went back into the
  // box. It names no account but the chat's own, and offers none (hard constraint 5); the cap stops
  // idle chats of the same account only.
  import { Button, Menu, Notice } from '@monolith/design-system';
  import { CircleAlert } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { CommandError, IdleChat, Result, SessionId } from '$lib/runtime/types';
  import { refusalOf } from '$lib/sessions/state';

  let {
    error,
    account,
    busy = false,
    idle,
    onsignin,
    onretry,
    onprogram,
    onstopidle,
    onstop,
    onnewchat,
    onclose,
  }: {
    error: CommandError;
    /** The chat's own account (or the draft's), as its label. */
    account: string;
    busy?: boolean;
    /** The account's idle chats, read when the cap's menu opens. */
    idle: () => Promise<Result<IdleChat[]>>;
    onsignin: () => void;
    onretry: () => void;
    /** How to install or update the program (the vendor's page, behind the link dialog). */
    onprogram: () => void;
    onstopidle: (chats: SessionId[]) => void;
    /** Ends the process that finishes its background work. */
    onstop?: () => void;
    onnewchat: () => void;
    onclose: () => void;
  } = $props();

  const t = i18n.t;
  let refusal = $derived(refusalOf(error));
  let text = $derived(
    t(refusal.text, { account, agent: t('line.agent'), program: t('line.program'), message: refusal.detail }),
  );

  let menu = $state(false);
  let chats = $state.raw<IdleChat[] | null>(null);
  let failed = $state<string | null>(null);
  let tries = $state(0);
  $effect(() => {
    void tries;
    if (!menu) return;
    let alive = true;
    chats = null;
    failed = null;
    void idle().then((r) => {
      if (!alive) return;
      if (r.status === 'ok') chats = r.data;
      else failed = r.error.message;
    });
    return () => {
      alive = false;
    };
  });

  const LABEL = {
    signIn: 'refusal.action.signIn',
    retry: 'refusal.action.retry',
    install: 'refusal.action.install',
    update: 'refusal.action.update',
    stop: 'refusal.action.stop',
    newChat: 'refusal.action.newChat',
  } as const;
  const RUN = {
    signIn: () => onsignin(),
    retry: () => onretry(),
    install: () => onprogram(),
    update: () => onprogram(),
    stop: () => onstop?.(),
    newChat: () => onnewchat(),
  } as const;
  let action = $derived(
    refusal.action === null || refusal.action === 'stopIdle' || (refusal.action === 'stop' && !onstop)
      ? undefined
      : { label: t(LABEL[refusal.action]), busy, onclick: RUN[refusal.action] },
  );
</script>

<Notice
  icon={CircleAlert}
  tone="error"
  role="alert"
  {action}
  {onclose}
  data-refusal={refusal.kind}
  data-dock-plate
>
  <span class="select-text">{text}</span>
  {#snippet actions()}
    {#if refusal.action === 'stopIdle'}
      <Menu.Root kind="action" bind:open={menu}>
        <Menu.Trigger>
          {#snippet child({ props })}
            <Button {...props} variant="ghost" size="sm" chevron {busy} data-stop-idle>
              {t('refusal.action.stopIdle')}
            </Button>
          {/snippet}
        </Menu.Trigger>
        <Menu.Content side="top" align="end" label={t('refusal.idle.label', { account })}>
          {#if failed}
            <Menu.Failed text={failed} onretry={() => tries++} />
          {:else if chats === null}
            <Menu.Loading />
          {:else if chats.length === 0}
            <Menu.Empty text={t('refusal.idle.none')} />
          {:else}
            {#each chats as chat (chat.sessionId)}
              <Menu.Item onselect={() => onstopidle([chat.sessionId])}>
                {chat.title || t('refusal.idle.untitled')}
              </Menu.Item>
            {/each}
            <Menu.Divider />
            <Menu.Item onselect={() => onstopidle((chats ?? []).map((c) => c.sessionId))}>
              {t('refusal.idle.all')}
            </Menu.Item>
          {/if}
        </Menu.Content>
      </Menu.Root>
    {/if}
  {/snippet}
</Notice>
