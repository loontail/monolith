// Where the vendor says how to install or update the program, behind the link dialog (the page is a
// constant of the core's). Monolith downloads and installs nothing.

import { api } from '$lib/ipc/client';
import { links, notices } from '$lib/stores';
import { ask } from '../settings/calls';

export async function programPage(): Promise<void> {
  const read = await ask(() => api.programsStatus());
  if (!read.ok) {
    notices.push('error', read.reason);
    return;
  }
  const page = read.data.find((program) => program.id === 'claude')?.page;
  if (page) await links.request(page);
}
