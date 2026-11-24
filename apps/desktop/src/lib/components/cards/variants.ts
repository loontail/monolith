// Card variants (W2-00b), keyed by the card's kind (cardKind of the request's interaction
// kind, lib/cards/model.ts), or by a tool with a card of its own (cardVariant; W3-01c: the
// Workflow card): the eyebrow label and icon, and optionally the body of an open card. Without `body` the card shows its built-in body for that kind (questions and
// elicitations: their form). A new kind is a
// CardKind (and its cardKind mapping) plus one entry here; the type requires the entry.
// Whatever a body shows, the card's options and their buttons stay the runtime's, answered
// only on the user's click (brief 8.4, C4).

import CircleHelp from '@lucide/svelte/icons/circle-help';
import ClipboardList from '@lucide/svelte/icons/clipboard-list';
import MessageSquareText from '@lucide/svelte/icons/message-square-text';
import Puzzle from '@lucide/svelte/icons/puzzle';
import ShieldQuestion from '@lucide/svelte/icons/shield-question';
import Workflow from '@lucide/svelte/icons/workflow';
import type { Component } from 'svelte';
import type { CardVariantKey } from '$lib/cards/model';
import type { MessageKey } from '$lib/i18n/index.svelte';
import type { CardEntry } from '$lib/stores/sessions.svelte';
import PermissionBody from './PermissionBody.svelte';
import PlanBody from './PlanBody.svelte';
import WorkflowBody from './WorkflowBody.svelte';

export interface CardBodyProps {
  entry: CardEntry;
}

export interface CardVariant {
  label: MessageKey;
  icon: Component<{ class?: string }>;
  /** The open card's body; the built-in one when absent. */
  body?: Component<CardBodyProps>;
}

export const CARD_VARIANTS: Readonly<Record<CardVariantKey, CardVariant>> = {
  permission: { label: 'card.kind.permission', icon: ShieldQuestion, body: PermissionBody },
  question: { label: 'card.kind.question', icon: CircleHelp },
  plan: { label: 'card.kind.plan', icon: ClipboardList, body: PlanBody },
  elicitation: { label: 'card.kind.elicitation', icon: MessageSquareText },
  other: { label: 'card.kind.other', icon: Puzzle },
  workflow: { label: 'card.kind.workflow', icon: Workflow, body: WorkflowBody },
};
