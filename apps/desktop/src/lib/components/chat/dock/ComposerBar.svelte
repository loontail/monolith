<script lang="ts">
  // What stands in place of the composer when the chat takes no message (docs/design/redesign/chat.md
  // 2.14): a fact and the one thing to do about it ("Archived" / Unarchive, "Open in the terminal" /
  // Show terminal). The draft, its files and the queue stay and come back with the composer.
  import { Button, type IconComponent } from '$lib/components/ui';

  interface Props {
    icon: IconComponent;
    text: string;
    action: { label: string; busy?: boolean; onclick: () => void };
    [attr: `data-${string}`]: unknown;
  }

  let { icon: Icon, text, action, ...rest }: Props = $props();
</script>

<div
  class="flex h-[52px] min-w-0 items-center gap-[11px] rounded-md border border-line-strong surface-card pr-2.5 pl-3.5"
  role="status"
  data-measure="composer-bar"
  {...rest}
>
  <Icon size={17} class="shrink-0 text-muted" />
  <span class="min-w-0 flex-1 truncate">{text}</span>
  <Button variant="quiet" busy={action.busy} onclick={action.onclick}>{action.label}</Button>
</div>
