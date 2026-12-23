/**
 * Words and phrases that members can't post. Whole words only; a trailing * also matches longer
 * words with that start. Kept to strong abuse, slurs, sexual insults and threats.
 *
 * Left out on purpose, because they are also names, communities, places or everyday words here:
 * dick, cock, lund, randi, chutia (Assamese community), sunni / சுன்னி (religion), wank* (Wankhede),
 * kutti (Tamil "little one"), chamar and other community names, sex, ass, bloody.
 * text-filter.spec.ts keeps these allowed: add a word there before removing it from this note.
 */
export const OFFENSIVE_WORDS: readonly string[] = [
  // English
  'fuck*', 'motherfuck*', 'mothafuck*', 'cunt', 'cunts', 'bitch', 'bitches', 'whore', 'whores', 'slut', 'sluts', 'slutty',
  'bastard', 'bastards', 'asshole', 'assholes', 'arsehole', 'arseholes', 'dickhead', 'dickheads', 'cocksucker', 'cocksuckers',
  'blowjob', 'blowjobs', 'handjob', 'wanker', 'wankers', 'pussy', 'boobs', 'tits', 'horny', 'porn', 'porno',
  'nigger*', 'nigga', 'niggas', 'faggot', 'faggots', 'rapist', 'rapists',
  // Hindi in English letters
  'madarchod*', 'maderchod*', 'madharchod*', 'behenchod*', 'behanchod*', 'bhenchod*', 'bhainchod*', 'benchod*',
  'bhosdi*', 'bhosadi*', 'bhosri*', 'chutiya', 'chutiye', 'chutiyo', 'chutiyapa', 'choot', 'gaand', 'gandu', 'gaandu',
  'lauda', 'laude', 'lawda', 'lavda', 'lavde', 'harami', 'haramkhor', 'haramzada', 'haramzadi', 'haramzade', 'haramjada', 'haramjadi',
  // Hindi
  'मादरचोद*', 'बहनचोद*', 'भेनचोद*', 'बेनचोद*', 'भोसड़ी*', 'भोसडी*', 'चूतिया', 'चूतिये', 'चुतिया', 'चुतिये', 'गांडू', 'गाण्डू',
  'लौड़ा', 'लौड़े', 'रंडी', 'रण्डी', 'हरामी', 'हरामखोर', 'हरामज़ादा', 'हरामज़ादी', 'हरामज़ादे',
  // Tamil in English letters
  'thevidiya*', 'thevdiya*', 'thevadiya*', 'devidiya*', 'devdiya*', 'pundai', 'punda', 'pundamavane', 'pundaimavane',
  'ootha', 'ommala', 'oombu', 'koothi', 'thayoli', 'thaayoli', 'thaioli',
  // Tamil
  'தேவடியா*', 'தேவிடியா*', 'புண்டை*', 'புண்ட', 'ஓத்தா', 'ஒத்தா', 'ஒம்மால', 'ஊம்பு', 'கூதி', 'தாயோளி', 'தாயோலி',
];

/** Matched as consecutive whole words. */
export const OFFENSIVE_PHRASES: readonly string[] = [
  'kill yourself', 'i will kill you', 'i ll kill you', 'gonna kill you', 'going to kill you',
  'rape you', 'rape her', 'send nudes', 'send me nudes', 'send nude', 'sex chat', 'suck my',
  'randi ki', 'saali randi', 'sali randi',
];
