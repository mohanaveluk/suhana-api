import { Injectable, Optional } from '@nestjs/common';
import { createHash } from 'crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AiReportTranslation } from '../user/entity';
import { AiProviderName, AiTextService } from '../../shared/ai/ai-text.service';
import {
  ASTROLOGY_LANGUAGES, astrologyGlossary, isReportLanguage, reportLanguageOptions,
} from '../../shared/astrology/astrology-terms';

export type ReportSource = 'horoscope' | 'birth_date';

/** Which language a report came back in, for the switch and the note on each report. */
export interface ReportLanguageInfo {
  /** The language the report text is in. */
  language: string;
  /** The language that was asked for (differs from `language` only when translating failed). */
  requested: string;
  /** True when the text was translated from English by AI. */
  translated: boolean;
  /** Shown on a translated report. */
  note: string | null;
  /** The languages the switch offers. */
  languages: { code: string; name: string; nativeName: string }[];
}

/**
 * Values the website and app use to pick colours / icons (category, severity…) and names
 * of people and astrology terms. They stay in English inside the report; their translations
 * go into `_labels` so the screens can show the Tamil word while still reading the English one.
 */
const LABEL_KEYS = new Set(['category', 'compatibilityCategory', 'severity', 'doshas']);
const KEEP_KEYS = new Set([
  ...LABEL_KEYS, 'name', 'rasi', 'nakshatra', 'lagna', 'manglikStatus', 'gender', 'raw',
  'dateOfBirth', 'timeOfBirth', 'placeOfBirth',
  // Chart data the screens read (positions, "(Retrograde)", house numbers): not prose.
  'planetPositions', 'housePlacements', 'birthChart', 'navamsaLagna',
]);
/** Per-planet blocks: only the `compatibility` sentence is prose; personOne/personTwo are placements. */
const PLANET_BLOCK_KEY = 'planets';

/** Batches stay well inside the model's output limit (Tamil needs several tokens per word). */
const MAX_BATCH_CHARS = 2500;
const TRANSLATION_PROVIDER_ENV = 'REPORT_TRANSLATION_AI_PROVIDER';
const RETRY_DELAY_MS = 1500;

type Path = (string | number)[];

/**
 * Translates AI reports from English into a member's language and saves each translation,
 * so a couple pays for one translation per language. Only free text is sent to the model,
 * as a numbered list; scores, booleans, names and category values are never touched, so a
 * report's numbers are identical in every language.
 *
 * The provider comes from REPORT_TRANSLATION_AI_PROVIDER (default gemini) and the model from
 * REPORT_TRANSLATION_<PROVIDER>_MODEL (default: the provider's standard model).
 */
@Injectable()
export class ReportTranslationService {
  private readonly inFlight = new Map<string, Promise<Record<string, any>>>();

  constructor(
    @InjectRepository(AiReportTranslation)
    private readonly repo: Repository<AiReportTranslation>,
    @Optional() private readonly aiText?: AiTextService,
  ) {}

  info(requested: string, language: string): ReportLanguageInfo {
    const translated = language !== 'en';
    return {
      language,
      requested,
      translated,
      note: translated ? 'Translated by AI. Scores are the same in every language.' : null,
      languages: reportLanguageOptions(),
    };
  }

  /**
   * The report in `lang`. English (or an unknown language) returns it unchanged. With
   * `sourceId`, a saved translation is reused and a new one is saved; without (the English
   * report could not be saved) it is translated but not kept. Throws when translating fails;
   * callers then show English.
   */
  async translate(
    source: ReportSource,
    sourceId: string | null,
    report: Record<string, any>,
    lang: string,
  ): Promise<Record<string, any>> {
    if (lang === 'en' || !isReportLanguage(lang) || !report || typeof report !== 'object') return report;

    if (sourceId) {
      const saved = await this.repo.findOne({ where: { sourceType: source, sourceId, language: lang } });
      if (saved?.report) return saved.report;
    }

    const id = sourceId ?? createHash('sha256').update(JSON.stringify(report)).digest('hex');
    const key = `${source}|${id}|${lang}`;
    let pending = this.inFlight.get(key);
    if (!pending) {
      pending = this.translateAndSave(source, sourceId, report, lang);
      this.inFlight.set(key, pending);
      pending.finally(() => this.inFlight.delete(key)).catch(() => undefined);
    }
    return pending;
  }

  private async translateAndSave(
    source: ReportSource,
    sourceId: string | null,
    report: Record<string, any>,
    lang: string,
  ): Promise<Record<string, any>> {
    const translated = await this.translateReport(report, lang);
    if (sourceId) {
      try {
        await this.repo.save(this.repo.create({ sourceType: source, sourceId, language: lang, report: translated }));
      } catch {
        // Saved by a parallel request (unique index) or the DB hiccupped — still show it.
      }
    }
    return translated;
  }

  /** Exposed for tests: the whole report with its free text and labels translated. */
  async translateReport(report: Record<string, any>, lang: string): Promise<Record<string, any>> {
    const texts: { path: Path; text: string }[] = [];
    const labels = new Set<string>();
    collect(report, [], texts, labels, false);

    const translatedTexts = await this.translateList(texts.map((t) => t.text), lang);
    const labelList = [...labels];
    const translatedLabels = labelList.length ? await this.translateList(labelList, lang, true) : [];

    const out = structuredClone(report);
    texts.forEach(({ path }, i) => setAt(out, path, translatedTexts[i]));
    const labelMap: Record<string, string> = {};
    labelList.forEach((l, i) => { if (translatedLabels[i]) labelMap[l] = translatedLabels[i]; });
    out._labels = labelMap;
    out._language = lang;
    return out;
  }

  /** Translates a list of strings in batches; same length and order back, or throws. */
  private async translateList(items: string[], lang: string, short = false): Promise<string[]> {
    if (!items.length) return [];
    const batches: string[][] = [];
    let current: string[] = [];
    let size = 0;
    for (const item of items) {
      if (current.length && size + item.length > MAX_BATCH_CHARS) {
        batches.push(current);
        current = [];
        size = 0;
      }
      current.push(item);
      size += item.length;
    }
    if (current.length) batches.push(current);
    const results = await Promise.all(batches.map((b) => this.translateBatchWithRetry(b, lang, short)));
    return results.flat();
  }

  /** One retry when the provider is briefly overloaded or rate-limited (503 / 429). */
  private async translateBatchWithRetry(items: string[], lang: string, short: boolean): Promise<string[]> {
    try {
      return await this.translateBatch(items, lang, short);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!/\b(503|429)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|overloaded|high demand/i.test(message)) throw err;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      return this.translateBatch(items, lang, short);
    }
  }

  private async translateBatch(items: string[], lang: string, short: boolean): Promise<string[]> {
    if (!this.aiText) throw new Error('AI text service not available');
    const language = ASTROLOGY_LANGUAGES.find((l) => l.code === lang);
    if (!language) throw new Error(`Unsupported language ${lang}`);
    const provider: AiProviderName = this.aiText.resolveProvider(TRANSLATION_PROVIDER_ENV, null, 'gemini');
    const system = [
      `You translate parts of a matrimony compatibility report from English into ${language.name} (${language.nativeName}) for Indian families.`,
      'Write natural, warm, respectful everyday ' + language.name + ' that parents can read easily. Keep the meaning exactly; do not add, drop or soften anything.',
      'Keep numbers, percentages and people\'s names exactly as they are.',
      `Write in ${language.name} script throughout; do not leave English words in the text unless there is truly no ${language.name} word for them.`,
      short
        ? 'Each item is a short label (a category, severity or dosha name): answer with a short label only.'
        : 'Each item is a sentence or paragraph: translate all of it.',
      `For astrology terms use exactly these ${language.name} names:`,
      ...astrologyGlossary(lang),
      'Answer with JSON only: {"items": [ ... ]} with exactly one translated string per input item, in the same order.',
    ].join('\n');
    const prompt = JSON.stringify({ items });
    const text = await this.aiText.generate(provider, {
      system,
      prompt,
      json: true,
      maxTokens: 16384,
      temperature: 0.2,
      model: this.aiText.modelFor(provider, `REPORT_TRANSLATION_${provider.toUpperCase()}_MODEL`),
    });
    const parsed = JSON.parse(text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim());
    const out: unknown = Array.isArray(parsed) ? parsed : parsed?.items;
    if (!Array.isArray(out) || out.length !== items.length || out.some((s) => typeof s !== 'string')) {
      throw new Error(`Translation returned ${Array.isArray(out) ? out.length : 'no'} items for ${items.length}`);
    }
    return out as string[];
  }
}

/** Free text (to translate) and label values (to translate into _labels) in report order. */
function collect(
  node: unknown,
  path: Path,
  texts: { path: Path; text: string }[],
  labels: Set<string>,
  underLabelKey: boolean,
): void {
  if (typeof node === 'string') {
    const value = node.trim();
    if (!value || !/\p{L}/u.test(value)) return;
    if (underLabelKey) labels.add(node);
    else texts.push({ path, text: node });
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((item, i) => collect(item, [...path, i], texts, labels, underLabelKey));
    return;
  }
  if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key.startsWith('_')) continue;
      if (KEEP_KEYS.has(key)) {
        if (LABEL_KEYS.has(key)) collect(value, [...path, key], texts, labels, true);
        continue;
      }
      if (key === PLANET_BLOCK_KEY && value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [planet, block] of Object.entries(value as Record<string, any>)) {
          if (block && typeof block === 'object' && typeof block.compatibility === 'string') {
            collect(block.compatibility, [...path, key, planet, 'compatibility'], texts, labels, false);
          }
        }
        continue;
      }
      collect(value, [...path, key], texts, labels, underLabelKey);
    }
  }
}

function setAt(root: any, path: Path, value: string): void {
  let node = root;
  for (let i = 0; i < path.length - 1; i++) node = node[path[i]];
  node[path[path.length - 1]] = value;
}
