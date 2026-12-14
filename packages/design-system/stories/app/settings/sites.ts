// What the stories of Settings > Browser share: the browser's status read as the page reads it, and
// the answers sites were given forgotten, as each row's Forget does it. Over the dev mocks.

import { browser } from '$lib/stores';

/** The status and the choices read, as the page reads them. */
export async function readBrowser(): Promise<void> {
  await browser.ensure();
  await browser.refreshChoices();
}

/** Every answer of every profile forgotten: no site has one. */
export async function forgetAnswers(): Promise<void> {
  await readBrowser();
  for (const identity of browser.identities)
    for (const rule of (await browser.sites(identity)) ?? []) await browser.forgetSite(identity, rule);
}
