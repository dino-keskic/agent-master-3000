/**
 * Pure spoken-question reading and direct reply resolution for ACP
 * `elicitation/create` (`PendingQuestion`) prompts.
 *
 * Ensures Voice Mode reads the actual question fields and choice options aloud
 * cleanly, accepts natural spoken answers (choice labels, ordinals, booleans,
 * numbers, multi-field answers, freeform text, or decline/cancel), and never
 * forwards garbage or leaves a blocked question tool prompt hanging.
 */

import {
  QuestionValue,
  missingQuestionFields,
  questionAnswerContent
} from '../agent/questionForm.js';
import { PendingQuestion, PermissionAnswer, QuestionField, QuestionOption } from '../types.js';
import { stripMarkdownForSpeech } from './speechFormat.js';

export type QuestionDraft = Record<string, QuestionValue>;

export type SpokenQuestionOutcome =
  | { kind: 'decline'; answer: PermissionAnswer; spoken: string }
  | { kind: 'resolved'; answer: PermissionAnswer; spoken: string }
  | { kind: 'partial'; draft: QuestionDraft; followUpPrompt: string }
  | { kind: 'unclear'; clarifyPrompt: string };

const DECLINE_RE = /^(?:decline|skip|skip it|cancel|pass|no thanks|never mind|ignore|reject|dismiss)$/i;
const YES_RE = /\b(?:yes|yeah|yep|yup|sure|ok|okay|confirm|continue|go ahead|proceed|enable|true|do it|done)\b/i;
const NO_RE = /\b(?:no|nope|nah|false|disable|skip|dont|do not|negative)\b/i;

const SMALL_NUMBERS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12
};

const ORDINAL_PATTERNS: { index: number | 'last'; pattern: RegExp }[] = [
  { index: 0, pattern: /\b(?:first(?:\s+one)?|option\s+(?:one|1)|number\s+(?:one|1)|#?1)\b/i },
  { index: 1, pattern: /\b(?:second(?:\s+one)?|option\s+(?:two|2)|number\s+(?:two|2)|#?2)\b/i },
  { index: 2, pattern: /\b(?:third(?:\s+one)?|option\s+(?:three|3)|number\s+(?:three|3)|#?3)\b/i },
  { index: 3, pattern: /\b(?:fourth(?:\s+one)?|option\s+(?:four|4)|number\s+(?:four|4)|#?4)\b/i },
  { index: 4, pattern: /\b(?:fifth(?:\s+one)?|option\s+(?:five|5)|number\s+(?:five|5)|#?5)\b/i },
  { index: 'last', pattern: /\b(?:last(?:\s+one)?)\b/i }
];

const MANAGER_QUERY_START_RE = /^(?:what|why|how|who|where|when|tell|ask|check|show|list|status|board|manager|open)\b/i;

function normalizePhrase(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Seeds spoken draft values ONLY with schema defaults so required boolean/text
 * fields without an explicit default stay pending until the user answers them.
 */
function seedVoiceDraft(fields: QuestionField[], priorDraft?: QuestionDraft): QuestionDraft {
  const seeded: QuestionDraft = {};
  for (const field of fields) {
    if (priorDraft && priorDraft[field.name] !== undefined) {
      seeded[field.name] = priorDraft[field.name]!;
    } else if (field.default !== undefined) {
      seeded[field.name] = field.default;
    }
  }
  return seeded;
}

function activeFields(question: PendingQuestion, draft?: QuestionDraft): QuestionField[] {
  const values = seedVoiceDraft(question.fields, draft);
  const requiredMissing = missingQuestionFields(question.fields, values);
  if (requiredMissing.length > 0) return requiredMissing;
  return question.fields.filter((f) => values[f.name] === undefined);
}

function joinOptionsSpoken(labels: string[]): string {
  const cleaned = labels.map((l) => stripMarkdownForSpeech(l)).filter(Boolean);
  if (cleaned.length === 0) return '';
  if (cleaned.length === 1) return cleaned[0]!;
  if (cleaned.length <= 4) {
    return `${cleaned.slice(0, -1).join(', ')}, or ${cleaned[cleaned.length - 1]}`;
  }
  return `${cleaned.slice(0, 3).join(', ')}, or check the screen for more options`;
}

function fieldPromptText(field: QuestionField): string {
  return stripMarkdownForSpeech(field.title || field.description || field.name.replace(/[_-]+/g, ' '));
}

function ensureQuestionSentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * Formats a `PendingQuestion` into natural spoken prose, reading both the
 * top-level prompt and the next unanswered field's question + choices.
 */
export function formatQuestionPrompt(
  taskTitle: string | undefined,
  question: PendingQuestion,
  draft?: QuestionDraft,
  opts: { includeTaskName?: boolean } = {}
): string {
  const title = stripMarkdownForSpeech(taskTitle || '') || 'A task';
  const msgClean = stripMarkdownForSpeech(question.message || '');
  const prefix = opts.includeTaskName !== false ? `${title} asks: ` : '';

  if (question.fields.length === 0) {
    const base = msgClean || 'Please confirm to continue';
    if (question.mode === 'url' && question.url) {
      return `${opts.includeTaskName !== false ? `${title} needs confirmation: ` : ''}${ensureQuestionSentence(base)} Open the link on screen, or say continue or decline.`;
    }
    return `${opts.includeTaskName !== false ? `${title} needs confirmation: ` : ''}${ensureQuestionSentence(base)} Say continue or decline.`;
  }

  const remaining = activeFields(question, draft);
  const current = remaining[0] ?? question.fields[0]!;
  const fieldText = fieldPromptText(current);
  const sameAsMessage =
    normalizePhrase(msgClean) !== '' &&
    (normalizePhrase(msgClean) === normalizePhrase(fieldText) ||
      normalizePhrase(msgClean).includes(normalizePhrase(fieldText)));

  const parts: string[] = [];
  if (msgClean && (!draft || Object.keys(draft).length === 0)) {
    parts.push(`${prefix}${ensureQuestionSentence(msgClean)}`);
    if (fieldText && !sameAsMessage) parts.push(ensureQuestionSentence(fieldText));
  } else if (fieldText) {
    parts.push(`${prefix}${ensureQuestionSentence(fieldText)}`);
  } else {
    parts.push(`${prefix}Please answer the question on screen.`);
  }

  if (current.type === 'boolean') {
    parts.push('Say yes or no.');
  } else if (current.options && current.options.length > 0) {
    const choices = joinOptionsSpoken(current.options.map((opt) => opt.label));
    if (choices) {
      parts.push(
        current.type === 'array'
          ? `Options are ${choices}. You can pick one or more.`
          : `Options are ${choices}.`
      );
    }
  } else if (!draft || Object.keys(draft).length === 0) {
    parts.push('Say your answer, or say decline.');
  }

  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function matchChoiceOptions(spoken: string, options: QuestionOption[]): QuestionOption[] {
  const norm = normalizePhrase(spoken);
  if (!norm) return [];

  if (/\b(?:all(?:\s+of\s+them)?|every\s+one|both)\b/i.test(norm) && options.length <= 3) {
    if (/\bboth\b/i.test(norm) && options.length === 2) return [...options];
    if (/\ball\b/i.test(norm)) return [...options];
  }

  const matched: QuestionOption[] = [];
  const seen = new Set<string>();
  const add = (opt: QuestionOption) => {
    if (seen.has(opt.value)) return;
    seen.add(opt.value);
    matched.push(opt);
  };

  for (const opt of options) {
    const labelNorm = normalizePhrase(opt.label);
    const valNorm = normalizePhrase(opt.value);
    if ((labelNorm && (norm === labelNorm || new RegExp(`\\b${escapeRegExp(labelNorm)}\\b`).test(norm))) ||
        (valNorm && (norm === valNorm || new RegExp(`\\b${escapeRegExp(valNorm)}\\b`).test(norm)))) {
      add(opt);
    }
  }

  for (const rule of ORDINAL_PATTERNS) {
    if (!rule.pattern.test(norm)) continue;
    const idx = rule.index === 'last' ? options.length - 1 : rule.index;
    const picked = options[idx];
    if (picked) add(picked);
  }

  return matched;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseBooleanValue(spoken: string): boolean | undefined {
  const hasYes = YES_RE.test(spoken);
  const hasNo = NO_RE.test(spoken);
  if (hasYes && !hasNo) return true;
  if (hasNo && !hasYes) return false;
  return undefined;
}

function parseNumericValue(spoken: string, integerOnly: boolean): number | undefined {
  const numMatch = /-?\d+(?:\.\d+)?/.exec(spoken);
  if (numMatch) {
    const parsed = Number(numMatch[0]);
    if (Number.isFinite(parsed)) return integerOnly ? Math.trunc(parsed) : parsed;
  }
  const tokens = normalizePhrase(spoken).split(' ');
  for (const tok of tokens) {
    if (tok in SMALL_NUMBERS) return SMALL_NUMBERS[tok];
  }
  return undefined;
}

function matchSingleFieldValue(
  spoken: string,
  field: QuestionField
): { ok: true; value: QuestionValue; label: string } | { ok: false } {
  if (field.type === 'boolean') {
    const boolVal = parseBooleanValue(spoken);
    return boolVal === undefined ? { ok: false } : { ok: true, value: boolVal, label: boolVal ? 'Yes' : 'No' };
  }

  if (field.options && field.options.length > 0) {
    const picks = matchChoiceOptions(spoken, field.options);
    if (picks.length === 0) return { ok: false };
    if (field.type === 'array') {
      return {
        ok: true,
        value: picks.map((p) => p.value),
        label: picks.map((p) => stripMarkdownForSpeech(p.label)).join(' and ')
      };
    }
    if (picks.length > 1) return { ok: false };
    return {
      ok: true,
      value: picks[0]!.value,
      label: stripMarkdownForSpeech(picks[0]!.label) || picks[0]!.value
    };
  }

  if (field.type === 'number' || field.type === 'integer') {
    const num = parseNumericValue(spoken, field.type === 'integer');
    return num === undefined ? { ok: false } : { ok: true, value: num, label: String(num) };
  }

  const trimmed = spoken.trim();
  if (!trimmed) return { ok: false };
  return { ok: true, value: trimmed, label: 'Answered.' };
}

/**
 * Resolves a spoken utterance against an open `PendingQuestion`, supporting
 * option matching, ordinals, booleans, numbers, multi-field forms, and freeform replies.
 */
export function resolveSpokenQuestionAnswer(
  transcript: string,
  question: PendingQuestion,
  priorDraft?: QuestionDraft
): SpokenQuestionOutcome {
  const trimmed = transcript.trim();
  const norm = normalizePhrase(trimmed);

  if (DECLINE_RE.test(norm)) {
    return {
      kind: 'decline',
      answer: { kind: 'question', requestId: question.requestId, action: 'decline' },
      spoken: 'Declined.'
    };
  }

  if (question.fields.length === 0) {
    const bool = parseBooleanValue(norm);
    if (bool === false) {
      return {
        kind: 'decline',
        answer: { kind: 'question', requestId: question.requestId, action: 'decline' },
        spoken: 'Declined.'
      };
    }
    if (bool === true) {
      return {
        kind: 'resolved',
        answer: { kind: 'question', requestId: question.requestId, action: 'accept', content: {} },
        spoken: 'Confirmed.'
      };
    }
    return {
      kind: 'unclear',
      clarifyPrompt: 'Please say continue or decline.'
    };
  }

  const draft: QuestionDraft = seedVoiceDraft(question.fields, priorDraft);
  const remaining = activeFields(question, priorDraft);
  const current = remaining[0] ?? question.fields[0]!;

  // Opportunistically fill secondary required fields if also answered in the same utterance
  // (e.g. "staging and confirm"), while validating the active field cleanly.
  const firstMatch = matchSingleFieldValue(trimmed, current);
  if (!firstMatch.ok) {
    return {
      kind: 'unclear',
      clarifyPrompt: formatQuestionPrompt(undefined, question, priorDraft, { includeTaskName: false })
    };
  }

  draft[current.name] = firstMatch.value;
  const filledLabels: string[] = [firstMatch.label];

  for (const field of remaining.slice(1)) {
    // Only pre-fill structured fields (choices, boolean, numbers) from the same utterance;
    // never reuse freeform text across two separate open-ended fields.
    if (field.type === 'string' && !field.options?.length) continue;
    const secondary = matchSingleFieldValue(trimmed, field);
    if (secondary.ok) {
      draft[field.name] = secondary.value;
    }
  }

  const stillMissing = missingQuestionFields(question.fields, draft);
  if (stillMissing.length > 0) {
    const nextPrompt = formatQuestionPrompt(undefined, question, draft, { includeTaskName: false });
    const ack = firstMatch.label === 'Answered.' ? 'Got it.' : `Got ${filledLabels[0]}.`;
    return {
      kind: 'partial',
      draft,
      followUpPrompt: `${ack} ${nextPrompt}`.trim()
    };
  }

  const spoken =
    question.fields.length === 1 && firstMatch.label !== 'Answered.'
      ? `Sent ${firstMatch.label}.`
      : 'Answered.';
  return {
    kind: 'resolved',
    answer: {
      kind: 'question',
      requestId: question.requestId,
      action: 'accept',
      content: questionAnswerContent(question.fields, draft)
    },
    spoken
  };
}

/**
 * Decides whether a spoken utterance during Manager chat is a direct fast-path
 * reply to a worker task's open question versus a broader request for Manager.
 */
export function looksLikeDirectQuestionReply(
  transcript: string,
  question: PendingQuestion,
  opts: { justAsked: boolean }
): boolean {
  const norm = normalizePhrase(transcript);
  if (!norm) return false;
  const words = norm.split(' ');

  if (DECLINE_RE.test(norm)) return opts.justAsked;
  if (words.length > 6 || MANAGER_QUERY_START_RE.test(norm)) return false;

  const remaining = activeFields(question);
  const current = remaining[0];
  if (!current) {
    return opts.justAsked && words.length <= 4 && parseBooleanValue(norm) !== undefined;
  }

  if (current.options && current.options.length > 0) {
    return matchChoiceOptions(norm, current.options).length > 0;
  }

  if (current.type === 'boolean') {
    return opts.justAsked && parseBooleanValue(norm) !== undefined;
  }

  if (current.type === 'number' || current.type === 'integer') {
    return opts.justAsked && parseNumericValue(norm, current.type === 'integer') !== undefined;
  }

  return opts.justAsked && words.length <= 5;
}
