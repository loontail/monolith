<script lang="ts">
  import { DropdownMenu } from 'bits-ui';
  import { menuLine } from './look';
  import { menuOf } from './state';

  menuOf('Divider');
</script>

<DropdownMenu.Separator class={menuLine} />
