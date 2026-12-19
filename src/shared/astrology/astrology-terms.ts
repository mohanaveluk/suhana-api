/**
 * Rashi, Nakshatra and Manglik names in the languages members read.
 *
 * `value` is what profiles store and what matching, search and the AI prompts use.
 * It never changes. The other names are for display only, so a member can find their
 * own Rashi in the dropdown in their language.
 *
 * Served by GET /v1/lookup/astrology-terms to the website and the mobile app, which
 * show the stored English value when a name is missing.
 * Add a language: add it to ASTROLOGY_LANGUAGES and a `names.<code>` entry on every
 * term. Have a native speaker review the names before release.
 */
export interface AstrologyLanguage {
  code: string;
  /** English name of the language, e.g. "Tamil". */
  name: string;
  /** The language's own name, e.g. "தமிழ்". */
  nativeName: string;
  /** Mother-tongue values (lowercase) that default a member to this language. */
  motherTongues: string[];
}

export interface AstrologyTermName {
  /** In the language's own script, e.g. "மகரம்". */
  native: string;
  /** The same name in English letters, as people type it, e.g. "Magaram". */
  latin: string;
}

export interface AstrologyTerm {
  value: string;
  /** Western / plain-English meaning, e.g. "Capricorn". */
  english?: string;
  names: Record<string, AstrologyTermName>;
}

export interface AstrologyTerms {
  languages: AstrologyLanguage[];
  rashi: AstrologyTerm[];
  nakshatra: AstrologyTerm[];
  manglik: AstrologyTerm[];
}

export const ASTROLOGY_LANGUAGES: AstrologyLanguage[] = [
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', motherTongues: ['tamil'] },
];

const ta = (native: string, latin: string) => ({ ta: { native, latin } });

export const RASHI_TERMS: AstrologyTerm[] = [
  { value: 'Mesha', english: 'Aries', names: ta('மேஷம்', 'Mesham') },
  { value: 'Vrishabha', english: 'Taurus', names: ta('ரிஷபம்', 'Rishabam') },
  { value: 'Mithuna', english: 'Gemini', names: ta('மிதுனம்', 'Mithunam') },
  { value: 'Karka', english: 'Cancer', names: ta('கடகம்', 'Kadagam') },
  { value: 'Simha', english: 'Leo', names: ta('சிம்மம்', 'Simmam') },
  { value: 'Kanya', english: 'Virgo', names: ta('கன்னி', 'Kanni') },
  { value: 'Tula', english: 'Libra', names: ta('துலாம்', 'Thulaam') },
  { value: 'Vrishchika', english: 'Scorpio', names: ta('விருச்சிகம்', 'Viruchigam') },
  { value: 'Dhanu', english: 'Sagittarius', names: ta('தனுசு', 'Dhanusu') },
  { value: 'Makara', english: 'Capricorn', names: ta('மகரம்', 'Magaram') },
  { value: 'Kumbha', english: 'Aquarius', names: ta('கும்பம்', 'Kumbam') },
  { value: 'Meena', english: 'Pisces', names: ta('மீனம்', 'Meenam') },
];

export const NAKSHATRA_TERMS: AstrologyTerm[] = [
  { value: 'Ashwini', names: ta('அசுவினி', 'Aswini') },
  { value: 'Bharani', names: ta('பரணி', 'Bharani') },
  { value: 'Krittika', names: ta('கார்த்திகை', 'Karthigai') },
  { value: 'Rohini', names: ta('ரோகிணி', 'Rohini') },
  { value: 'Mrigashira', names: ta('மிருகசீரிடம்', 'Mirugaseeridam') },
  { value: 'Ardra', names: ta('திருவாதிரை', 'Thiruvathirai') },
  { value: 'Punarvasu', names: ta('புனர்பூசம்', 'Punarpoosam') },
  { value: 'Pushya', names: ta('பூசம்', 'Poosam') },
  { value: 'Ashlesha', names: ta('ஆயில்யம்', 'Aayilyam') },
  { value: 'Magha', names: ta('மகம்', 'Magam') },
  { value: 'Purva Phalguni', names: ta('பூரம்', 'Pooram') },
  { value: 'Uttara Phalguni', names: ta('உத்திரம்', 'Uthiram') },
  { value: 'Hasta', names: ta('அஸ்தம்', 'Hastham') },
  { value: 'Chitra', names: ta('சித்திரை', 'Chithirai') },
  { value: 'Swati', names: ta('சுவாதி', 'Swathi') },
  { value: 'Vishakha', names: ta('விசாகம்', 'Visakam') },
  { value: 'Anuradha', names: ta('அனுஷம்', 'Anusham') },
  { value: 'Jyeshtha', names: ta('கேட்டை', 'Kettai') },
  { value: 'Moola', names: ta('மூலம்', 'Moolam') },
  { value: 'Purva Ashadha', names: ta('பூராடம்', 'Pooradam') },
  { value: 'Uttara Ashadha', names: ta('உத்திராடம்', 'Uthiradam') },
  { value: 'Shravana', names: ta('திருவோணம்', 'Thiruvonam') },
  { value: 'Dhanishtha', names: ta('அவிட்டம்', 'Avittam') },
  { value: 'Shatabhisha', names: ta('சதயம்', 'Sadhayam') },
  { value: 'Purva Bhadrapada', names: ta('பூரட்டாதி', 'Poorattathi') },
  { value: 'Uttara Bhadrapada', names: ta('உத்திரட்டாதி', 'Uthirattathi') },
  { value: 'Revati', names: ta('ரேவதி', 'Revathi') },
];

export const MANGLIK_TERMS: AstrologyTerm[] = [
  { value: 'Manglik', english: 'Has Mars dosha', names: ta('செவ்வாய் தோஷம் உண்டு', 'Chevvai Dosham undu') },
  { value: 'Non-Manglik', english: 'No Mars dosha', names: ta('செவ்வாய் தோஷம் இல்லை', 'Chevvai Dosham illai') },
  { value: 'Partial Manglik', english: 'Mild Mars dosha', names: ta('பகுதி செவ்வாய் தோஷம்', 'Paguthi Chevvai Dosham') },
  { value: 'Unknown', english: 'Not known', names: ta('தெரியவில்லை', 'Theriyavillai') },
];

export const ASTROLOGY_TERMS: AstrologyTerms = {
  languages: ASTROLOGY_LANGUAGES,
  rashi: RASHI_TERMS,
  nakshatra: NAKSHATRA_TERMS,
  manglik: MANGLIK_TERMS,
};
