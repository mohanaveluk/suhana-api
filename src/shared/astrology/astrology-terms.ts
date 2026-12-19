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
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', motherTongues: ['telugu'] },
  { code: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ', motherTongues: ['kannada'] },
  { code: 'ml', name: 'Malayalam', nativeName: 'മലയാളം', motherTongues: ['malayalam'] },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', motherTongues: ['hindi'] },
];

type Pair = [native: string, latin: string];

/** Names in ASTROLOGY_LANGUAGES order: Tamil, Telugu, Kannada, Malayalam, Hindi. */
const names = (...pairs: Pair[]): Record<string, AstrologyTermName> =>
  Object.fromEntries(pairs.map(([native, latin], i) => [ASTROLOGY_LANGUAGES[i].code, { native, latin }]));

// Regional names differ (Malayalam uses its own calendar names, e.g. Medam for Mesha; Telugu and
// Kannada say Kuja Dosham for Manglik). Have native speakers review before release.
export const RASHI_TERMS: AstrologyTerm[] = [
  { value: 'Mesha', english: 'Aries', names: names(['மேஷம்', 'Mesham'], ['మేషం', 'Mesham'], ['ಮೇಷ', 'Mesha'], ['മേടം', 'Medam'], ['मेष', 'Mesh']) },
  { value: 'Vrishabha', english: 'Taurus', names: names(['ரிஷபம்', 'Rishabam'], ['వృషభం', 'Vrushabham'], ['ವೃಷಭ', 'Vrushabha'], ['ഇടവം', 'Edavam'], ['वृषभ', 'Vrishabh']) },
  { value: 'Mithuna', english: 'Gemini', names: names(['மிதுனம்', 'Mithunam'], ['మిథునం', 'Mithunam'], ['ಮಿಥುನ', 'Mithuna'], ['മിഥുനം', 'Mithunam'], ['मिथुन', 'Mithun']) },
  { value: 'Karka', english: 'Cancer', names: names(['கடகம்', 'Kadagam'], ['కర్కాటకం', 'Karkatakam'], ['ಕರ್ಕಾಟಕ', 'Karkataka'], ['കർക്കടകം', 'Karkidakam'], ['कर्क', 'Kark']) },
  { value: 'Simha', english: 'Leo', names: names(['சிம்மம்', 'Simmam'], ['సింహం', 'Simham'], ['ಸಿಂಹ', 'Simha'], ['ചിങ്ങം', 'Chingam'], ['सिंह', 'Singh']) },
  { value: 'Kanya', english: 'Virgo', names: names(['கன்னி', 'Kanni'], ['కన్య', 'Kanya'], ['ಕನ್ಯಾ', 'Kanya'], ['കന്നി', 'Kanni'], ['कन्या', 'Kanya']) },
  { value: 'Tula', english: 'Libra', names: names(['துலாம்', 'Thulaam'], ['తుల', 'Tula'], ['ತುಲಾ', 'Tula'], ['തുലാം', 'Thulam'], ['तुला', 'Tula']) },
  { value: 'Vrishchika', english: 'Scorpio', names: names(['விருச்சிகம்', 'Viruchigam'], ['వృశ్చికం', 'Vruschikam'], ['ವೃಶ್ಚಿಕ', 'Vrushchika'], ['വൃശ്ചികം', 'Vrischikam'], ['वृश्चिक', 'Vrishchik']) },
  { value: 'Dhanu', english: 'Sagittarius', names: names(['தனுசு', 'Dhanusu'], ['ధనుస్సు', 'Dhanussu'], ['ಧನು', 'Dhanu'], ['ധനു', 'Dhanu'], ['धनु', 'Dhanu']) },
  { value: 'Makara', english: 'Capricorn', names: names(['மகரம்', 'Magaram'], ['మకరం', 'Makaram'], ['ಮಕರ', 'Makara'], ['മകരം', 'Makaram'], ['मकर', 'Makar']) },
  { value: 'Kumbha', english: 'Aquarius', names: names(['கும்பம்', 'Kumbam'], ['కుంభం', 'Kumbham'], ['ಕುಂಭ', 'Kumbha'], ['കുംഭം', 'Kumbham'], ['कुंभ', 'Kumbh']) },
  { value: 'Meena', english: 'Pisces', names: names(['மீனம்', 'Meenam'], ['మీనం', 'Meenam'], ['ಮೀನ', 'Meena'], ['മീനം', 'Meenam'], ['मीन', 'Meen']) },
];

export const NAKSHATRA_TERMS: AstrologyTerm[] = [
  { value: 'Ashwini', names: names(['அசுவினி', 'Aswini'], ['అశ్విని', 'Ashwini'], ['ಅಶ್ವಿನಿ', 'Ashwini'], ['അശ്വതി', 'Ashwathi'], ['अश्विनी', 'Ashwini']) },
  { value: 'Bharani', names: names(['பரணி', 'Bharani'], ['భరణి', 'Bharani'], ['ಭರಣಿ', 'Bharani'], ['ഭരണി', 'Bharani'], ['भरणी', 'Bharani']) },
  { value: 'Krittika', names: names(['கார்த்திகை', 'Karthigai'], ['కృత్తిక', 'Kruttika'], ['ಕೃತ್ತಿಕಾ', 'Kruttika'], ['കാർത്തിക', 'Karthika'], ['कृत्तिका', 'Krittika']) },
  { value: 'Rohini', names: names(['ரோகிணி', 'Rohini'], ['రోహిణి', 'Rohini'], ['ರೋಹಿಣಿ', 'Rohini'], ['രോഹിണി', 'Rohini'], ['रोहिणी', 'Rohini']) },
  { value: 'Mrigashira', names: names(['மிருகசீரிடம்', 'Mirugaseeridam'], ['మృగశిర', 'Mrugasira'], ['ಮೃಗಶಿರ', 'Mrugashira'], ['മകയിരം', 'Makayiram'], ['मृगशिरा', 'Mrigashira']) },
  { value: 'Ardra', names: names(['திருவாதிரை', 'Thiruvathirai'], ['ఆరుద్ర', 'Arudra'], ['ಆರ್ದ್ರಾ', 'Ardra'], ['തിരുവാതിര', 'Thiruvathira'], ['आर्द्रा', 'Ardra']) },
  { value: 'Punarvasu', names: names(['புனர்பூசம்', 'Punarpoosam'], ['పునర్వసు', 'Punarvasu'], ['ಪುನರ್ವಸು', 'Punarvasu'], ['പുണർതം', 'Punartham'], ['पुनर्वसु', 'Punarvasu']) },
  { value: 'Pushya', names: names(['பூசம்', 'Poosam'], ['పుష్యమి', 'Pushyami'], ['ಪುಷ್ಯ', 'Pushya'], ['പൂയം', 'Pooyam'], ['पुष्य', 'Pushya']) },
  { value: 'Ashlesha', names: names(['ஆயில்யம்', 'Aayilyam'], ['ఆశ్లేష', 'Ashlesha'], ['ಆಶ್ಲೇಷಾ', 'Ashlesha'], ['ആയില്യം', 'Aayilyam'], ['आश्लेषा', 'Ashlesha']) },
  { value: 'Magha', names: names(['மகம்', 'Magam'], ['మఖ', 'Makha'], ['ಮಘಾ', 'Magha'], ['മകം', 'Makam'], ['मघा', 'Magha']) },
  { value: 'Purva Phalguni', names: names(['பூரம்', 'Pooram'], ['పుబ్బ', 'Pubba'], ['ಪೂರ್ವ ಫಾಲ್ಗುಣಿ', 'Purva Phalguni'], ['പൂരം', 'Pooram'], ['पूर्वा फाल्गुनी', 'Purva Phalguni']) },
  { value: 'Uttara Phalguni', names: names(['உத்திரம்', 'Uthiram'], ['ఉత్తర', 'Uttara'], ['ಉತ್ತರ ಫಾಲ್ಗುಣಿ', 'Uttara Phalguni'], ['ഉത്രം', 'Uthram'], ['उत्तरा फाल्गुनी', 'Uttara Phalguni']) },
  { value: 'Hasta', names: names(['அஸ்தம்', 'Hastham'], ['హస్త', 'Hasta'], ['ಹಸ್ತ', 'Hasta'], ['അത്തം', 'Atham'], ['हस्त', 'Hast']) },
  { value: 'Chitra', names: names(['சித்திரை', 'Chithirai'], ['చిత్త', 'Chitta'], ['ಚಿತ್ರಾ', 'Chitra'], ['ചിത്തിര', 'Chithira'], ['चित्रा', 'Chitra']) },
  { value: 'Swati', names: names(['சுவாதி', 'Swathi'], ['స్వాతి', 'Swathi'], ['ಸ್ವಾತಿ', 'Swati'], ['ചോതി', 'Chothi'], ['स्वाति', 'Swati']) },
  { value: 'Vishakha', names: names(['விசாகம்', 'Visakam'], ['విశాఖ', 'Visakha'], ['ವಿಶಾಖಾ', 'Vishakha'], ['വിശാഖം', 'Vishakham'], ['विशाखा', 'Vishakha']) },
  { value: 'Anuradha', names: names(['அனுஷம்', 'Anusham'], ['అనూరాధ', 'Anuradha'], ['ಅನುರಾಧಾ', 'Anuradha'], ['അനിഴം', 'Anizham'], ['अनुराधा', 'Anuradha']) },
  { value: 'Jyeshtha', names: names(['கேட்டை', 'Kettai'], ['జ్యేష్ఠ', 'Jyeshta'], ['ಜ್ಯೇಷ್ಠಾ', 'Jyeshtha'], ['തൃക്കേട്ട', 'Thrikketta'], ['ज्येष्ठा', 'Jyeshtha']) },
  { value: 'Moola', names: names(['மூலம்', 'Moolam'], ['మూల', 'Moola'], ['ಮೂಲ', 'Moola'], ['മൂലം', 'Moolam'], ['मूल', 'Mool']) },
  { value: 'Purva Ashadha', names: names(['பூராடம்', 'Pooradam'], ['పూర్వాషాఢ', 'Purvashadha'], ['ಪೂರ್ವಾಷಾಢ', 'Purvashadha'], ['പൂരാടം', 'Pooradam'], ['पूर्वाषाढ़ा', 'Purvashadha']) },
  { value: 'Uttara Ashadha', names: names(['உத்திராடம்', 'Uthiradam'], ['ఉత్తరాషాఢ', 'Uttarashadha'], ['ಉತ್ತರಾಷಾಢ', 'Uttarashadha'], ['ഉത്രാടം', 'Uthradam'], ['उत्तराषाढ़ा', 'Uttarashadha']) },
  { value: 'Shravana', names: names(['திருவோணம்', 'Thiruvonam'], ['శ్రవణం', 'Sravanam'], ['ಶ್ರವಣ', 'Shravana'], ['തിരുവോണം', 'Thiruvonam'], ['श्रवण', 'Shravan']) },
  { value: 'Dhanishtha', names: names(['அவிட்டம்', 'Avittam'], ['ధనిష్ఠ', 'Dhanishta'], ['ಧನಿಷ್ಠಾ', 'Dhanishtha'], ['അവിട്ടം', 'Avittam'], ['धनिष्ठा', 'Dhanishtha']) },
  { value: 'Shatabhisha', names: names(['சதயம்', 'Sadhayam'], ['శతభిషం', 'Satabhisham'], ['ಶತಭಿಷಾ', 'Shatabhisha'], ['ചതയം', 'Chathayam'], ['शतभिषा', 'Shatabhisha']) },
  { value: 'Purva Bhadrapada', names: names(['பூரட்டாதி', 'Poorattathi'], ['పూర్వాభాద్ర', 'Purvabhadra'], ['ಪೂರ್ವಾಭಾದ್ರ', 'Purvabhadra'], ['പൂരുരുട്ടാതി', 'Pooruruttathi'], ['पूर्वा भाद्रपद', 'Purva Bhadrapad']) },
  { value: 'Uttara Bhadrapada', names: names(['உத்திரட்டாதி', 'Uthirattathi'], ['ఉత్తరాభాద్ర', 'Uttarabhadra'], ['ಉತ್ತರಾಭಾದ್ರ', 'Uttarabhadra'], ['ഉത്തൃട്ടാതി', 'Uthrattathi'], ['उत्तरा भाद्रपद', 'Uttara Bhadrapad']) },
  { value: 'Revati', names: names(['ரேவதி', 'Revathi'], ['రేవతి', 'Revathi'], ['ರೇವತಿ', 'Revati'], ['രേവതി', 'Revathi'], ['रेवती', 'Revati']) },
];

export const MANGLIK_TERMS: AstrologyTerm[] = [
  { value: 'Manglik', english: 'Has Mars dosha', names: names(['செவ்வாய் தோஷம் உண்டு', 'Chevvai Dosham undu'], ['కుజ దోషం ఉంది', 'Kuja Dosham undi'], ['ಕುಜ ದೋಷ ಇದೆ', 'Kuja Dosha ide'], ['ചൊവ്വാദോഷം ഉണ്ട്', 'Chovva Dosham undu'], ['मांगलिक', 'Manglik']) },
  { value: 'Non-Manglik', english: 'No Mars dosha', names: names(['செவ்வாய் தோஷம் இல்லை', 'Chevvai Dosham illai'], ['కుజ దోషం లేదు', 'Kuja Dosham ledu'], ['ಕುಜ ದೋಷ ಇಲ್ಲ', 'Kuja Dosha illa'], ['ചൊവ്വാദോഷം ഇല്ല', 'Chovva Dosham illa'], ['मांगलिक नहीं', 'Manglik nahin']) },
  { value: 'Partial Manglik', english: 'Mild Mars dosha', names: names(['பகுதி செவ்வாய் தோஷம்', 'Paguthi Chevvai Dosham'], ['పాక్షిక కుజ దోషం', 'Pakshika Kuja Dosham'], ['ಭಾಗಶಃ ಕುಜ ದೋಷ', 'Bhagashah Kuja Dosha'], ['ഭാഗിക ചൊവ്വാദോഷം', 'Bhagika Chovva Dosham'], ['आंशिक मांगलिक', 'Anshik Manglik']) },
  { value: 'Unknown', english: 'Not known', names: names(['தெரியவில்லை', 'Theriyavillai'], ['తెలియదు', 'Teliyadu'], ['ಗೊತ್ತಿಲ್ಲ', 'Gottilla'], ['അറിയില്ല', 'Ariyilla'], ['पता नहीं', 'Pata nahin']) },
];

export const ASTROLOGY_TERMS: AstrologyTerms = {
  languages: ASTROLOGY_LANGUAGES,
  rashi: RASHI_TERMS,
  nakshatra: NAKSHATRA_TERMS,
  manglik: MANGLIK_TERMS,
};

/**
 * Languages an AI report (View match birth-date reading, AI horoscope report) can be read in:
 * English, in which reports are generated, plus every language above, into which they are
 * translated. Stored in user_preferences.report_language and accepted as `?lang=`.
 */
export const REPORT_LANGUAGE_CODES: string[] = ['en', ...ASTROLOGY_LANGUAGES.map((l) => l.code)];

export function isReportLanguage(code: unknown): code is string {
  return typeof code === 'string' && REPORT_LANGUAGE_CODES.includes(code);
}

/** The switch shown on each report: English first, then the translated languages. */
export function reportLanguageOptions(): { code: string; name: string; nativeName: string }[] {
  return [
    { code: 'en', name: 'English', nativeName: 'English' },
    ...ASTROLOGY_LANGUAGES.map(({ code, name, nativeName }) => ({ code, name, nativeName })),
  ];
}

/** "Mesha (Aries) = மேஷம்" lines for one language, so a translation uses the dropdown names. */
export function astrologyGlossary(lang: string): string[] {
  const lines: string[] = [];
  for (const term of [...RASHI_TERMS, ...NAKSHATRA_TERMS, ...MANGLIK_TERMS]) {
    const native = term.names[lang]?.native;
    if (native) lines.push(`${term.value}${term.english ? ` (${term.english})` : ''} = ${native}`);
  }
  return lines;
}
