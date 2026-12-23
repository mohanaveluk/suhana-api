import { BadRequestException } from '@nestjs/common';
import { OFFENSIVE_PHRASES, OFFENSIVE_WORDS } from './offensive-words';

/**
 * Refuses offensive text before it is saved or sent (App Store guideline 1.2). A word list on our
 * own server: nothing a member writes goes to an outside service for this.
 *
 * Plain functions, so any service can call them without new dependencies. Reports to the team are
 * never filtered: members must be able to quote what was said to them.
 */

const DISGUISES: Record<string, string> = { '@': 'a', '4': 'a', '3': 'e', '1': 'i', '!': 'i', '0': 'o', $: 's', '5': 's', '7': 't' };

/** Lower case, one Unicode form, without invisible characters or the Hindi nukta dot (often left out). */
function normalise(text: string): string {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f\u093c\u00ad\u200b-\u200d\u2060\ufeff]/g, '')
    .normalize('NFC');
}

const exact = new Set<string>();
const starts: string[] = [];
for (const entry of OFFENSIVE_WORDS) {
  if (entry.endsWith('*')) starts.push(normalise(entry.slice(0, -1)));
  else exact.add(normalise(entry));
}
const phrases = OFFENSIVE_PHRASES.map((p) => ` ${normalise(p)} `);
const latinWords = [...exact, ...starts].filter((w) => /^[a-z]+$/.test(w));

const isListed = (word: string) => exact.has(word) || starts.some((s) => word.startsWith(s));

function wordIsOffensive(raw: string): boolean {
  if (/^[a-z]+\*+[a-z*]*$/.test(raw)) {
    // Masked, as in f**k: at least two letters must be visible and fit a listed word of that length.
    const letters = raw.replace(/\*/g, '').length;
    const pattern = new RegExp(`^${raw.replace(/\*/g, '[a-z]')}$`);
    return letters >= 2 && latinWords.some((w) => pattern.test(w));
  }
  const word = raw.replace(/^[!*@$]+|[!*@$]+$/g, '');
  if (!word) return false;
  const plain = /[a-z]/.test(word) ? word.replace(/[@431!0$57]/g, (c) => DISGUISES[c]) : word;
  // fuuuck: a letter repeated three or more times counts as one, or as two.
  return [word, plain, plain.replace(/(.)\1{2,}/gu, '$1'), plain.replace(/(.)\1{2,}/gu, '$1$1')].some(isListed);
}

export function isOffensive(text: string | null | undefined): boolean {
  if (!text) return false;
  const clean = normalise(text);
  const words = clean.match(/[\p{L}\p{M}\p{N}@$!*]+/gu) ?? [];
  if (words.some(wordIsOffensive)) return true;

  // Letters spaced out: f u c k, f.u.c.k
  const spaced = clean.match(/(?<![\p{L}\p{M}])(?:[a-z][\s._-]+){2,}[a-z](?![\p{L}\p{M}])/gu) ?? [];
  if (spaced.some((s) => isListed(s.replace(/[^a-z]/g, '')))) return true;

  const sentence = ` ${(clean.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).join(' ')} `;
  return phrases.some((p) => sentence.includes(p));
}

/**
 * Throws a 400 naming the first part that must be edited. Keys are shown to the member, so write
 * them to fit "Please remove offensive language from ___".
 */
export function assertCleanText(parts: Record<string, string | string[] | null | undefined>): void {
  for (const [label, value] of Object.entries(parts)) {
    const texts = Array.isArray(value) ? value : [value];
    if (texts.some((t) => typeof t === 'string' && isOffensive(t))) {
      throw new BadRequestException({
        code: 'OFFENSIVE_TEXT',
        message: `Please remove offensive language from ${label} and try again.`,
      });
    }
  }
}
