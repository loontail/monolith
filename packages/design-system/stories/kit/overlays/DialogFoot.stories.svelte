<script module lang="ts">
  // DialogFoot: the foot of a dialog: a control of its own aside at the left (never words about the
  // action), then Cancel and the action at the right; what does not fit goes to the next line, also
  // at the right. An action that waits says why in its own tooltip, the foot says nothing. Dialog
  // draws it from its `actions` and `aside`; a dialog's own layout may draw it alone. Here each foot
  // stands on a card as wide as a dialog's form.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import Checkbox from '../../../src/Checkbox.svelte';
  import CopyButton from '../../../src/CopyButton.svelte';
  import DialogFoot from '../../../src/DialogFoot.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({ title: 'Kit/Overlays/DialogFoot', component: DialogFoot });
</script>

<Story name="Kinds" asChild>
  <Rows>
    <Row name="cancel, action">
      <div class="rounded-lg border border-line surface-card p-dialog" style="width: 480px">
        <DialogFoot>
          <Button variant="ghost">Cancel</Button>
          <Button variant="primary" hint="Enter">Rename</Button>
        </DialogFoot>
      </div>
    </Row>
    <Row name="aside">
      <div class="rounded-lg border border-line surface-card p-dialog" style="width: 480px">
        <DialogFoot>
          {#snippet aside()}<Checkbox size="sm" checked>Open it at start</Checkbox>{/snippet}
          <Button variant="ghost">Cancel</Button>
          <Button variant="primary">Save</Button>
        </DialogFoot>
      </div>
    </Row>
    <Row name="copy aside">
      <div class="rounded-lg border border-line surface-card p-dialog" style="width: 480px">
        <DialogFoot>
          {#snippet aside()}<CopyButton text="cargo test" label="Copy command" size="sm" />{/snippet}
          <Button variant="ghost">Close</Button>
        </DialogFoot>
      </div>
    </Row>
    <Row name="waits">
      <div class="rounded-lg border border-line surface-card p-dialog" style="width: 480px">
        <DialogFoot>
          <Button variant="ghost">Cancel</Button>
          <Button variant="primary" why="Type a name first">Create</Button>
        </DialogFoot>
      </div>
    </Row>
    <Row name="danger, busy">
      <div class="rounded-lg border border-line surface-card p-dialog" style="width: 420px">
        <DialogFoot>
          <Button variant="ghost" disabled>Cancel</Button>
          <Button variant="softDanger" busy>Delete</Button>
        </DialogFoot>
      </div>
    </Row>
  </Rows>
</Story>

<!-- What does not fit goes to the next line, at the right. -->
<Story name="Narrow" asChild>
  <div class="rounded-lg border border-line surface-card p-dialog" style="width: 420px">
    <DialogFoot>
      {#snippet aside()}<Checkbox size="sm">Do not ask again</Checkbox>{/snippet}
      <Button variant="ghost">Cancel and keep the old one</Button>
      <Button>Open in the system browser instead</Button>
      <Button variant="softDanger">Delete it on this computer</Button>
    </DialogFoot>
  </div>
</Story>
