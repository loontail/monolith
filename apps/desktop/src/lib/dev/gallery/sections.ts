// What the gallery shows, in order. A package that adds primitives adds its section here.

import type { Component } from 'svelte';
import Buttons from './Buttons.svelte';
import Choices from './Choices.svelte';
import Drawn from './Drawn.svelte';
import Fields from './Fields.svelte';
import Icons from './Icons.svelte';
import Marks from './Marks.svelte';
import Words from './Words.svelte';

export const SECTIONS: readonly { name: string; component: Component }[] = [
  { name: 'As drawn', component: Drawn },
  { name: 'Buttons', component: Buttons },
  { name: 'Choices', component: Choices },
  { name: 'Fields', component: Fields },
  { name: 'Identity and marks', component: Marks },
  { name: 'Text and lines', component: Words },
  { name: 'Icons', component: Icons },
];
