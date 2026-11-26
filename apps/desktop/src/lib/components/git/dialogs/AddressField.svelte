<script lang="ts">
  // The address of a repository (docs/design/redesign/git.md 2.9, 6.4): what is wrong with it is said under
  // the field.
  import { Field, Input } from '$lib/components/ui';
  import { addressProblem, isPlainHttp, type AddressProblem } from '$lib/git/names';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';

  interface Props {
    value: string;
    disabled?: boolean;
    onchange: (text: string) => void;
  }

  let { value, disabled = false, onchange }: Props = $props();
  const t = i18n.t;

  const PROBLEMS: Readonly<Record<AddressProblem, MessageKey>> = {
    notAnAddress: 'git.dialog.badAddress',
    kind: 'git.dialog.addressKind',
    secret: 'git.dialog.addressSecret',
  };
  let problem = $derived(addressProblem(value));
</script>

<Field label={t('git.dialog.address')} error={problem === null ? null : t(PROBLEMS[problem])}>
  {#snippet children({ id, describedby, invalid })}
    <Input
      bind:value={() => value, onchange}
      {id}
      {invalid}
      {disabled}
      mono
      maxlength={2048}
      aria-describedby={describedby}
      data-git-address
    />
    {#if problem === null && isPlainHttp(value)}
      <p class="text-label text-attention">{t('git.dialog.addressPlain')}</p>
    {/if}
  {/snippet}
</Field>
