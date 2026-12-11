<script lang="ts">
  // A chat's title renamed in place where it stands, its tile in the side bar or its tab (the head of
  // the strip): the text itself takes the caret, all of it selected (InlineInput). Enter or leaving it saves, Esc keeps the old one;
  // either ends the edit (`onend`, `keys`: by Enter or Esc, so the focus goes back). The keys typed
  // are the field's: the list around it does not move on them. An empty or unchanged title saves
  // nothing.
  import { untrack } from 'svelte';
  import { InlineInput } from '@monolith/design-system';
  import { TitleEdit } from '$lib/chat/titleEdit.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionId } from '$lib/runtime/types';
  import { sessions } from '$lib/stores';

  let {
    chatId,
    title,
    onend,
  }: { chatId: SessionId; title: string; onend: (by: 'keys' | 'leaving') => void } = $props();
  const t = i18n.t;

  // The chat and its title as the edit began: a rename saved by the blur of a field that goes is
  // this chat's.
  const id = untrack(() => chatId);
  const was = untrack(() => title);
  const edit = new TitleEdit();
  edit.begin(was);

  async function save(by: 'keys' | 'leaving'): Promise<void> {
    // Esc (or a save already done) ended the edit; the blur of the field that goes must not save.
    if (!edit.editing) return;
    const next = edit.commit(was);
    onend(by);
    if (next !== null) await sessions.rename(id, next);
  }

  function onkeydown(event: KeyboardEvent): void {
    event.stopPropagation();
    if (event.key === 'Enter') void save('keys');
    else if (event.key === 'Escape') {
      edit.cancel();
      onend('keys');
    } else return;
    event.preventDefault();
  }
</script>

<InlineInput
  bind:value={edit.draft}
  aria-label={t('shell.chat.title')}
  maxlength={200}
  {onkeydown}
  onblur={() => void save('leaving')}
  data-chat-title-field
/>
