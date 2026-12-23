import { BadRequestException } from '@nestjs/common';
import { OFFENSIVE_WORDS } from './offensive-words';
import { assertCleanText, isOffensive } from './text-filter';

describe('isOffensive', () => {
  it('finds every listed word, also inside a sentence', () => {
    for (const entry of OFFENSIVE_WORDS) {
      const word = entry.replace(/\*$/, '');
      expect([word, isOffensive(`hello ${word}, reply`)]).toEqual([word, true]);
    }
  });

  it.each([
    'FUCK you', 'what the fucking hell', 'fuuuuck', 'f*ck', 'f**k off', 'f u c k', 'f.u.c.k', 'b!tch', 'a$$hole', 'f\u200buck',
    'I will kill you', 'Send me nudes!', 'BHENCHOD', 'madarchodd', 'chutiyaaa', 'हरामज़ादा', 'हरामजादा', 'தேவடியாள்', 'you bitch!',
  ])('refuses %s', (text) => expect(isOffensive(text)).toBe(true));

  it.each([
    // Names, communities, places and religions
    'Dikshit', 'Moby Dick', 'Dick Cheney', 'Wankhede', 'Lund University', 'Chutia', 'Sunni Muslim', 'சுன்னி முஸ்லிம்', 'Randi Sharma',
    'Cockburn', 'Hancock', 'Scunthorpe', 'Kutti', 'Gandhi', 'Gandhari', 'Pandu', 'Lavanya', 'Laudya', 'Titus', 'Haramain',
    'Bob', 'Essex', 'Chamar', 'Mukherjee', 'K. S. Raman', 'A B C D',
    // Everyday text
    'I assist my class with assessments', 'Same sex siblings', 'My passion is cooking', 'He is a cocktail bartender',
    'Looking for a life partner, 5\'4", non-smoker', 'asha@example.com', 'Ph.D. in M.I.T.', '1000000', '***', '!!!', 'Hi!!!',
    'வணக்கம், நான் ஒரு பொறியாளர்', 'नमस्ते, मैं एक इंजीनियर हूँ', 'मेरा परिवार मुंबई में रहता है',
    'My commute will kill me', '', null, undefined,
  ])('allows %s', (text) => expect(isOffensive(text as string)).toBe(false));
});

describe('assertCleanText', () => {
  it('names the part to edit and carries a code for the apps', () => {
    try {
      assertCleanText({ 'your name': ['Asha', null], 'About me': 'you bitch' });
      throw new Error('not refused');
    } catch (e: any) {
      expect(e).toBeInstanceOf(BadRequestException);
      expect(e.getResponse()).toEqual({
        code: 'OFFENSIVE_TEXT',
        message: 'Please remove offensive language from About me and try again.',
      });
    }
  });

  it('accepts clean, empty and missing values', () => {
    expect(() => assertCleanText({ a: 'Hello', b: ['x', undefined], c: null, d: undefined, e: [] })).not.toThrow();
  });
});
