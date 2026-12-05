// What the gallery shows, in order. A package that adds primitives adds its section here.

import type { Component } from 'svelte';
import Buttons from './Buttons.svelte';
import Cards from './Cards.svelte';
import Choices from './Choices.svelte';
import Code from './Code.svelte';
import Drawn from './Drawn.svelte';
import Fields from './Fields.svelte';
import Glass from './Glass.svelte';
import GroupSections from './GroupSections.svelte';
import Icons from './Icons.svelte';
import Marks from './Marks.svelte';
import Messages from './Messages.svelte';
import Overlays from './Overlays.svelte';
import Panels from './Panels.svelte';
import Rows from './Rows.svelte';
import Surfaces from './Surfaces.svelte';
import Words from './Words.svelte';

export const SECTIONS: readonly { name: string; component: Component }[] = [
  { name: 'Frame and islands', component: Surfaces },
  { name: 'Glass', component: Glass },
  { name: 'Rows on glass', component: Rows },
  { name: 'As drawn', component: Drawn },
  { name: 'Buttons', component: Buttons },
  { name: 'Choices', component: Choices },
  { name: 'Fields', component: Fields },
  { name: 'Identity and marks', component: Marks },
  { name: 'Text and lines', component: Words },
  { name: 'Icons', component: Icons },
  { name: 'Panels as drawn', component: Panels },
  { name: 'Sections of rows', component: GroupSections },
  { name: 'Cards and rows', component: Cards },
  { name: 'States and messages', component: Messages },
  { name: 'Bars, code and diffs', component: Code },
  { name: 'Menus, popovers and dialogs', component: Overlays },
];
