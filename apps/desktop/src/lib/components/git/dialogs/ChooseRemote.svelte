<script lang="ts">
  // Where a branch without an upstream goes: the remotes, at the Push tool that is on screen (Git's
  // toolbar), else at the commit button whose Commit and push asked (the Changes window), or in a
  // dialog where neither is: there in a card, a click or Enter picks one, and the foot has only Cancel.
  import { Button, Dialog, PickList, Popover } from '@monolith/design-system';
  import { Cloud } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';

  interface Props {
    open: boolean;
    remotes: readonly string[];
    onpick: (remote: string) => void;
    onclose: () => void;
  }

  let { open, remotes, onpick, onclose }: Props = $props();
  const t = i18n.t;

  /** The first control of `selector` that is on screen: not in a hidden tab, and drawn. */
  const visible = (selector: string) =>
    [...document.querySelectorAll<HTMLElement>(selector)].find(
      (el) => !el.closest('[inert]') && el.offsetParent !== null,
    ) ?? null;
  const anchor = visible('[data-git-tool="push"]') ?? visible('[data-git-commit]');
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
    <Popover.Content width={POP_WIDTH.sm} {anchor} align="center" label={t('git.dialog.chooseRemote')}>
      <Popover.Head title={t('git.dialog.chooseRemote')} />
      {@render list()}
    </Popover.Content>
  </Popover.Root>
{:else}
  <Dialog {open} title={t('git.dialog.chooseRemote')} size="lg" {onclose}>
    <div class="flex min-h-0 flex-col rounded-lg border border-line p-inset">{@render list()}</div>
    {#snippet actions()}
      <Button variant="ghost" data-safe onclick={onclose}>{t('ui.cancel')}</Button>
    {/snippet}
  </Dialog>
{/if}
