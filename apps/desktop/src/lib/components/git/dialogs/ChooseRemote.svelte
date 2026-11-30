<script lang="ts">
  // Where a branch without an upstream goes: the remotes, at the Push control that is on screen, or in
  // a dialog where none is: there in a card, a click or Enter picks one, and the foot has only Cancel.
  import { Button, Dialog, PickList, Popover } from '$lib/components/ui';
  import { Cloud } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    open: boolean;
    remotes: readonly string[];
    onpick: (remote: string) => void;
    onclose: () => void;
  }

  let { open, remotes, onpick, onclose }: Props = $props();
  const t = i18n.t;

  const controls = document.querySelectorAll<HTMLElement>(
    '[data-git-tool="push"], [data-git-panel-tool="push"]',
  );
  const anchor = [...controls].find((el) => !el.closest('[inert]') && el.offsetParent !== null) ?? null;
</script>

{#snippet list()}
  <PickList.Root label={t('git.dialog.chooseRemote')}>
    <PickList.List>
      {#each remotes as remote (remote)}
        <PickList.Item
          value={remote}
          label={visibleText(remote)}
          icon={Cloud}
          onselect={() => onpick(remote)}
        />
      {/each}
    </PickList.List>
  </PickList.Root>
{/snippet}

{#if anchor}
  <Popover.Root
    bind:open={
      () => open,
      (on) => {
        if (!on) onclose();
      }
    }
  >
    <Popover.Content width={240} {anchor} align="center" label={t('git.dialog.chooseRemote')}>
      <Popover.Head title={t('git.dialog.chooseRemote')} />
      {@render list()}
    </Popover.Content>
  </Popover.Root>
{:else}
  <Dialog {open} title={t('git.dialog.chooseRemote')} size="lg" {onclose}>
    <div class="flex min-h-0 flex-col rounded-md border border-line p-1">{@render list()}</div>
    {#snippet actions()}
      <Button variant="ghost" data-safe onclick={onclose}>{t('ui.cancel')}</Button>
    {/snippet}
  </Dialog>
{/if}
