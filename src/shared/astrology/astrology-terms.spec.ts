import { ASTROLOGY_LANGUAGES, ASTROLOGY_TERMS } from './astrology-terms';

describe('ASTROLOGY_TERMS', () => {
  // The values profiles already store (website and app dropdowns). Never rename one.
  const stored = {
    rashi: ['Mesha', 'Vrishabha', 'Mithuna', 'Karka', 'Simha', 'Kanya', 'Tula', 'Vrishchika', 'Dhanu', 'Makara', 'Kumbha', 'Meena'],
    nakshatra: [
      'Ashwini', 'Bharani', 'Krittika', 'Rohini', 'Mrigashira', 'Ardra', 'Punarvasu', 'Pushya', 'Ashlesha',
      'Magha', 'Purva Phalguni', 'Uttara Phalguni', 'Hasta', 'Chitra', 'Swati', 'Vishakha', 'Anuradha',
      'Jyeshtha', 'Moola', 'Purva Ashadha', 'Uttara Ashadha', 'Shravana', 'Dhanishtha', 'Shatabhisha',
      'Purva Bhadrapada', 'Uttara Bhadrapada', 'Revati',
    ],
    manglik: ['Manglik', 'Non-Manglik', 'Partial Manglik', 'Unknown'],
  };

  it.each(Object.keys(stored) as (keyof typeof stored)[])('%s keeps the stored values in order', (key) => {
    expect(ASTROLOGY_TERMS[key].map((t) => t.value)).toEqual(stored[key]);
  });

  it('names every term in every language', () => {
    for (const key of Object.keys(stored) as (keyof typeof stored)[]) {
      for (const term of ASTROLOGY_TERMS[key]) {
        for (const lang of ASTROLOGY_LANGUAGES) {
          expect(term.names[lang.code]?.native?.trim()).toBeTruthy();
          expect(term.names[lang.code]?.latin?.trim()).toBeTruthy();
        }
      }
    }
  });
});
