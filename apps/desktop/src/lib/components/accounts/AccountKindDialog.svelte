<script lang="ts">
  // The kind of an account, as the user confirms it (profiles.md 3.6, T12): Personal or
  // Organization, with the plan the CLI reported as a hint only. An organization account
  // gets two questions: zero data retention and HIPAA (brief 5.6, POL-71). Continuing a
  // chat in another account later (W4-09) warns from these answers; nothing here picks an
  // account or reads usage (C5).
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { planLabel, suggestedKind } from '$lib/accounts/model';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { AccountKind, ProfileView } from '$lib/runtime/types';
  import { accounts } from '$lib/stores';
  import { cn } from '$lib/utils';

  let { view, onClose }: { view: ProfileView | null; onClose: () => void } = $props();
  const t = i18n.t;
  const uid = $props.id();

  type Answer = 'yes' | 'no' | 'unknown';
  const answerOf = (v: boolean | null | undefined): Answer =>
    v === true ? 'yes' : v === false ? 'no' : 'unknown';
  const valueOf = (a: Answer): boolean | null => (a === 'yes' ? true : a === 'no' ? false : null);

  let kind = $state<AccountKind | null>(null);
  let zdr = $state<Answer>('unknown');
  let hipaa = $state<Answer>('unknown');
  let saving = $state(false);
  let plan = $derived(planLabel(view?.account.plan));
  let suggested = $derived(suggestedKind(view?.account.plan));

  $effect(() => {
    if (!view) return;
    kind = view.account.kind ?? suggested;
    zdr = answerOf(view.account.zdr);
    hipaa = answerOf(view.account.hipaa);
  });

  async function save(): Promise<void> {
    if (!view || !kind || saving) return;
    saving = true;
    try {
      const organization = kind === 'organization';
      const done = await accounts.setKind(
        view.profile.id,
        kind,
        organization ? valueOf(zdr) : null,
        organization ? valueOf(hipaa) : null,
      );
      if (done) onClose();
    } finally {
      saving = false;
    }
  }

  const KINDS: { id: AccountKind; title: MessageKey; body: MessageKey }[] = [
    { id: 'personal', title: 'account.kind.personal', body: 'account.kind.personalBody' },
    { id: 'organization', title: 'account.kind.organization', body: 'account.kind.organizationBody' },
  ];
  const ANSWERS: { id: Answer; label: MessageKey }[] = [
    { id: 'yes', label: 'account.kind.yes' },
    { id: 'no', label: 'account.kind.no' },
    { id: 'unknown', label: 'account.kind.dontKnow' },
  ];
</script>

{#snippet question(id: string, label: MessageKey, value: Answer, set: (a: Answer) => void)}
  <div class="flex flex-col gap-1.5" role="radiogroup" aria-labelledby={id}>
    <p {id} class="text-[12.5px] font-medium text-foreground">{t(label)}</p>
    <div class="flex gap-1.5">
      {#each ANSWERS as answer (answer.id)}
        <button
          type="button"
          role="radio"
          aria-checked={value === answer.id}
          class={cn(
            'h-7 rounded-md border px-2.5 text-[12.5px] transition-colors duration-150',
            value === answer.id
              ? 'border-foreground/60 bg-selected text-foreground'
              : 'border-border text-muted-foreground hover:bg-hover hover:text-foreground',
          )}
          onclick={() => set(answer.id)}
        >
          {t(answer.label)}
        </button>
      {/each}
    </div>
  </div>
{/snippet}

<Dialog.Root
  open={view !== null}
  onOpenChange={(next) => {
    if (!next) onClose();
  }}
>
  <Dialog.Content class="sm:max-w-[480px]" data-kind-dialog>
    <Dialog.Header>
      <Dialog.Title>{t('account.kind.title', { label: view?.profile.label ?? '' })}</Dialog.Title>
      <Dialog.Description>{t('account.kind.body')}</Dialog.Description>
    </Dialog.Header>
    {#if plan}
      <p class="text-[12.5px] text-muted-foreground">{t('account.kind.detected', { plan })}</p>
    {/if}
    <div class="flex flex-col gap-2" role="radiogroup" aria-label={t('account.kind.menu')}>
      {#each KINDS as option (option.id)}
        <button
          type="button"
          role="radio"
          aria-checked={kind === option.id}
          class={cn(
            'flex flex-col gap-0.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors duration-150',
            kind === option.id ? 'border-foreground/60 bg-selected' : 'border-border hover:bg-hover',
          )}
          onclick={() => (kind = option.id)}
        >
          <span class="flex items-center gap-2 text-[13px] font-medium text-foreground">
            {t(option.title)}
            {#if suggested === option.id}
              <span
                class="rounded-full border border-border px-1.5 py-px text-[11px] font-normal text-muted-foreground"
              >
                {t('account.kind.suggested')}
              </span>
            {/if}
          </span>
          <span class="text-[12px] leading-[1.45] text-muted-foreground">{t(option.body)}</span>
        </button>
      {/each}
    </div>
    {#if kind === 'organization'}
      <div class="flex flex-col gap-3 rounded-xl border border-border px-3.5 py-3" data-org-questions>
        {@render question(`${uid}-zdr`, 'account.kind.zdr', zdr, (a) => (zdr = a))}
        {@render question(`${uid}-hipaa`, 'account.kind.hipaa', hipaa, (a) => (hipaa = a))}
      </div>
    {/if}
    <Dialog.Footer>
      <Button variant="ghost" onclick={onClose}>{t('common.cancel')}</Button>
      <Button disabled={!kind || saving} onclick={() => void save()}>{t('account.kind.save')}</Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
