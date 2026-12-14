// What the stories of a browser tab do on its bar: open a menu or a popover once the page is there.

import { click, find, pause } from './play';

/** Clicks `selector` on the bar once the page is there, and waits for `wait`. */
export const openOnBar = (selector: string, wait: string) => async (): Promise<void> => {
  await pause(900);
  await click(selector);
  await find(wait);
  await pause(400);
};
