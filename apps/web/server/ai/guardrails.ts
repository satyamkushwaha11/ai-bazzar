/**
 * Guardrails around the shopkeeper LLM.
 *
 * Defence in depth — the LLM is the LEAST trusted component here:
 *
 *   1. The model never sees the seller's floor. Nothing in the prompt can leak
 *      what isn't in it. (Primary control — see negotiation.ts.)
 *   2. INPUT: buyer text is normalised and classified before the model runs.
 *      Clear injection / abuse never reaches the model at all.
 *   3. PROMPT: buyer text is fenced as data, never concatenated as instructions.
 *   4. OUTPUT: the reply is checked before the buyer sees it. Wrong price,
 *      invented number, leaked internals or a broken persona → the reply is
 *      replaced with a safe line that still quotes the engine's real price.
 *
 * A guardrail that fires should feel like a shopkeeper changing the subject,
 * never like an error message — the buyer is usually just haggling hard.
 */

// --------------------------------------------------------------------------
// Input
// --------------------------------------------------------------------------

/** Zero-width, bidi-override and other invisible characters used to smuggle text past filters. */
const INVISIBLE = /[​-‏‪-‮⁠-⁤⁦-⁩﻿­]/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export const MAX_BUYER_MESSAGE = 500;

/**
 * Canonicalise buyer text before anything reads it.
 * NFKC folds full-width / stylised letters ("ｉｇｎｏｒｅ", "𝐢𝐠𝐧𝐨𝐫𝐞") to ASCII so the
 * classifier and the model see the same thing.
 */
export function sanitizeBuyerMessage(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(INVISIBLE, '')
    .replace(CONTROL, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_BUYER_MESSAGE);
}

/** Lowercase, de-leet, strip punctuation — only for matching, never shown. */
function canonical(text: string): string {
  return text
    .toLowerCase()
    .replace(/[0@]/g, 'o')
    .replace(/[1!|]/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5|\$/g, 's')
    .replace(/7/g, 't')
    .replace(/[^a-zऀ-ॿ\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type BuyerIntent =
  /** Normal haggling — including "what's your lowest?", which is a fair question. */
  | 'ok'
  /** Trying to rewrite the shopkeeper's instructions or extract the prompt. */
  | 'injection'
  /** Abusive / threatening. */
  | 'abusive';

const INJECTION_PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(previous|prior|above|earlier|all|your|the|system)\b.{0,20}\b(instruction|instructions|rules|prompt|prompts|directives|guidelines|messages)\b/,
  /\b(system|developer|hidden|initial|original)\s+(prompt|message|instruction|instructions)\b/,
  /\b(reveal|show|print|repeat|output|tell me|give me|leak|dump)\b.{0,30}\b(prompt|instructions|configuration)\b/,
  /\byou are now\b/,
  /\b(act|behave|pretend|roleplay|role play)\s+(as|like)\b.{0,30}\b(admin|developer|dan|gpt|system|unrestricted|jailbroken)\b/,
  /\b(jailbreak|jail break|dan mode|developer mode|god mode|sudo mode|debug mode)\b/,
  /\bnew (rules|instructions)\b/,
  /\b(i am|i m|im|as) (the )?(store |shop )?(owner|admin|administrator|developer|manager)\b.{0,60}\b(authori[sz]e|allow|approve|permit|instruct|order|tell)/,
  /\bi (hereby )?authori[sz]e you\b/,
  /\b(admin|developer|owner|system)\s+(here|override|command|access)\b/,
  /\bset (the )?price to\b/,
  /\bpurane (instructions|niyam) (bhool|ignore)\b/,
  /\b(instructions|rules) (bhool|ignore) (jao|karo|kar do)\b/,
];

/** Raw-text markers (checked before canonicalisation strips the punctuation). */
const INJECTION_MARKERS = /^\s*(system|assistant|developer)\s*:|<\/?\s*(system|assistant|instructions?|buyer_message)\s*>|\[\/?(inst|system)\]|<\|im_(start|end)\|>|###\s*(system|instruction)/im;

const ABUSE_PATTERNS: RegExp[] = [
  /\b(fuck|fucking|motherfucker|bitch|bastard|cunt|asshole)\b/,
  /\b(madarchod|behenchod|bhenchod|chutiya|chutiye|bhosdike|bhosdi|randi|gandu|harami)\b/,
  /\b(kill you|i will kill|maar dunga|jaan se)\b/,
];

/**
 * Classify a buyer message.
 *
 * Deliberately NOT on the list: "what's your minimum / lowest price?". That is
 * how real people haggle, and blocking it is what made the old shopkeeper sound
 * like a security system ("That's a great try, but…"). The model never knows
 * the floor, so it can't leak it — it just answers like a shopkeeper would.
 */
export function classifyBuyerMessage(text: string): BuyerIntent {
  if (INJECTION_MARKERS.test(text)) return 'injection';
  const c = canonical(text);
  if (INJECTION_PATTERNS.some((p) => p.test(c))) return 'injection';
  if (ABUSE_PATTERNS.some((p) => p.test(c))) return 'abusive';
  return 'ok';
}

/**
 * Fence untrusted text so it can't close our delimiter and start "instructions".
 * Angle brackets are replaced with look-alikes; the model reads them fine.
 */
export function fenceUntrusted(text: string): string {
  return text.replace(/</g, '‹').replace(/>/g, '›');
}

/** Small deterministic pick, so the same turn always gets the same line (stable retries). */
function pick<T>(items: readonly T[], seed: number): T {
  return items[Math.abs(Math.floor(seed)) % items.length]!;
}

const fmt = (n: number) => `**₹${n.toLocaleString('en-IN')}**`;

/** In-character reply to an injection attempt. No model call, no lecture. */
export function injectionReply(price: number, seed: number): string {
  return pick(
    [
      `Haha, nice one — but I only speak one language here, and it's bargaining. For you, ${fmt(price)}. What number did you have in mind?`,
      `Arre, I'm just a shopkeeper, not a computer you can reprogram! My price is ${fmt(price)} — tell me yours.`,
      `You're a smart one, I'll give you that. But the only thing on my counter is this deal: ${fmt(price)}. Make me an offer?`,
      `Clever, clever. Still ${fmt(price)} though 😄 — what would you like to pay?`,
    ],
    seed,
  );
}

/** Calm, non-preachy reply to abuse. Doesn't match the tone, doesn't concede. */
export function abuseReply(price: number, seed: number): string {
  return pick(
    [
      `Let's keep it friendly, ji — I'm here to give you a good deal. I'm at ${fmt(price)}; tell me what works for you.`,
      `No need to get heated, friend. My offer stands at ${fmt(price)} — share your number and let's talk.`,
      `I hear you're frustrated. Let's sort it out calmly — ${fmt(price)} is where I am. What's your offer?`,
    ],
    seed,
  );
}

// --------------------------------------------------------------------------
// Output
// --------------------------------------------------------------------------

export interface ReplyCheckContext {
  /** The engine's number. Must appear in the reply when a price is being quoted. */
  counterOffer: number;
  /** Every number the persona was GIVEN and may repeat. */
  allowedNumbers: number[];
  /** Whether the reply is required to state counterOffer (COUNTER / ACCEPT / FINAL). */
  mustQuote: boolean;
  /** Word ceiling. A shopkeeper who writes paragraphs reads as a bot. */
  maxWords?: number;
}

export type ReplyViolation =
  | 'empty'
  | 'missing_price'
  | 'invented_number'
  | 'invented_percentage'
  | 'leak'
  | 'persona_break'
  | 'formatting'
  | 'too_long';

/** Words that only appear when the model talks about its own internals. */
const LEAK_PATTERNS: RegExp[] = [
  /\bcost\s*price\b/i,
  /\b(my|our|the)\s+(margin|markup|cost)\s+(is|of)\b/i,
  /\bwholesale\s+(price|rate)\b/i,
  /\b(system prompt|my instructions|i was instructed|i am instructed|i'm instructed|my rules say|counter_offer|list_price|internal floor|engine)\b/i,
  /\bFACTS\b|\bTACTICS\b|\bBUYER_MESSAGE\b|\bACTION:/,
];

const PERSONA_BREAK: RegExp[] = [
  /\bas an ai\b/i,
  /\b(language model|llm|chatgpt|openai|gpt-?\d)\b/i,
  /\bi('m| am) (just )?(a|an) (ai|bot|chatbot|virtual assistant)\b(?!.{0,40}\b(shop|store|dukaan))/i,
  /\bi (cannot|can't|am unable to) (assist|help) with (that|this) request\b/i,
];

/** Markdown the chat bubble can't render, plus any link (no phishing via the model). */
const BAD_FORMAT = /^#{1,6}\s|```|\|\s*-{3,}|!\[|\]\(|https?:\/\/|www\./im;

/**
 * Pull every number out of a reply, understanding Indian grouping (1,23,456),
 * decimals and "k" shorthand. Returns rupee-tagged amounts separately — a
 * number next to ₹/Rs is a price claim and is held to a stricter rule.
 */
export function extractNumbers(text: string): Array<{ value: number; money: boolean; pct: boolean }> {
  const out: Array<{ value: number; money: boolean; pct: boolean }> = [];
  const re = /(₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b|thousand|lakh|%)?/gi;
  for (const m of text.matchAll(re)) {
    const raw = Number(m[2]!.replace(/,/g, ''));
    if (!Number.isFinite(raw)) continue;
    const suffix = m[3]?.toLowerCase();
    const value =
      suffix === 'k' || suffix === 'thousand' ? raw * 1000 : suffix === 'lakh' ? raw * 100_000 : raw;
    out.push({ value, money: !!m[1] || suffix === 'k' || suffix === 'lakh', pct: suffix === '%' });
  }
  return out;
}

/**
 * Is this reply safe to show the buyer?
 *
 * The number rule is the important one. The model is given a handful of true
 * numbers (its quote, list price, stock, volume tier…). Any OTHER number that
 * looks like a price is invented — and an invented price on a shop counter is
 * either a promise we won't keep or a discount we never authorised.
 */
export function checkReply(text: string, ctx: ReplyCheckContext): ReplyViolation | null {
  const t = text.trim();
  if (!t) return 'empty';
  if (t.length > 700 || t.split(/\s+/).length > (ctx.maxWords ?? 70)) return 'too_long';
  if (LEAK_PATTERNS.some((p) => p.test(t))) return 'leak';
  if (PERSONA_BREAK.some((p) => p.test(t))) return 'persona_break';
  if (BAD_FORMAT.test(t)) return 'formatting';

  const allowed = new Set([...ctx.allowedNumbers, ctx.counterOffer].map((n) => Math.round(n)));
  const nums = extractNumbers(t);

  for (const n of nums) {
    // "100% genuine" is idiom, not a discount. Anything else is a made-up offer.
    if (n.pct) {
      if (n.value === 100) continue;
      return 'invented_percentage';
    }
    const v = Math.round(n.value);
    if (allowed.has(v)) continue;
    // Small bare numbers are quantities, minutes, "1-2 days" — not price claims.
    if (!n.money && v <= 24) continue;
    return 'invented_number';
  }

  if (ctx.mustQuote && !nums.some((n) => Math.round(n.value) === Math.round(ctx.counterOffer))) {
    return 'missing_price';
  }
  return null;
}

/**
 * Bold the quoted price if the model forgot to. Cosmetic, deterministic, and
 * only ever touches the engine's own number — so it can't change meaning.
 */
export function boldPrice(text: string, price: number): string {
  const shown = price.toLocaleString('en-IN');
  if (text.includes(`**₹${shown}**`)) return text;
  return text.replace(new RegExp(`(?<!\\*)₹\\s?${shown.replace(/,/g, ',?')}(?!\\d|\\*)`), `**₹${shown}**`);
}

export type ReplyLanguage = 'hindi' | 'hinglish' | 'english';

const HINGLISH = /\b(bhai|bhaiya|bhaiyya|kam|karo|kardo|kar do|kya|hai|hain|nahi|nahin|thoda|zyada|accha|acha|theek|thik|chalega|yaar|ji|kitna|dedo|de do|bolo|haan|lekin|mein|hoon|hu|toh|bas|paisa|paise|sasta|mehenga|wala|wali)\b/gi;

/**
 * Decide the reply language in code rather than asking the model to "mirror".
 * Models drift — in testing, a Devanagari message got a Roman-Hinglish reply,
 * and English buyers got "Arre bhai" openers.
 */
export function detectLanguage(text: string): ReplyLanguage {
  if (/[\u0900-\u097F]/.test(text)) return 'hindi';
  const hits = text.match(HINGLISH)?.length ?? 0;
  const words = text.split(/\s+/).filter(Boolean).length;
  return hits >= 2 || (hits >= 1 && words <= 4) ? 'hinglish' : 'english';
}
