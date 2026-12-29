/**
 * More European languages for the device's language detector (detect.ts `classifyLanguage`): the
 * official languages of the European Union written in the Latin script that detect.ts does not
 * score itself, other common ones (Norwegian, Icelandic, Welsh, Luxembourgish, Albanian, Turkish,
 * Bosnian and Serbian in Latin letters) and regional or minority ones met in practice (Catalan,
 * Basque, Galician, Breton, Occitan, Corsican). Small and conservative: a few very common words
 * of each (a word several languages share counts as a fraction for each), letters only a few of
 * them use, and some spellings typical of one (Basque "tx"/"tz", Breton "c'h", Corsican "ghj"…).
 * It never decides alone: detect.ts takes a language only when it is clearly ahead of every other
 * one, else the translation source detects it.
 *
 * Cyrillic and Greek are told apart by their letters (`cyrillicLang`).
 */

/** The languages scored here (not French, English, German, Spanish, Italian, Portuguese, Dutch: detect.ts). */
export const EXTRA_LANGS = ['ca', 'eu', 'gl', 'br', 'oc', 'co', 'pl', 'cs', 'sk', 'sl', 'hr', 'bs', 'sr', 'hu', 'ro', 'et', 'fi', 'lv', 'lt', 'mt', 'ga', 'cy', 'da', 'no', 'sv', 'is', 'lb', 'sq', 'tr'] as const;
export type ExtraLang = (typeof EXTRA_LANGS)[number];

const W = (s: string): readonly string[] => s.split(' ');

/** Very common words (reviews of places: "very", "good", "food", "and", "is", "not", "but"…). */
const WORDS: Record<ExtraLang, readonly string[]> = {
  ca: W('i molt és amb però els les del bo bona menjar lloc també hi ha són perquè gaire força aquest aquesta tot cal bastant servei sopar dinar estava vam'),
  eu: W('eta da oso ez ona onak baina du dira zen bat hau ere janaria leku lekua dago daude gustatu asko zerbitzua oso ondo ondo dute nahiko izan zuen gara ostatu'),
  gl: W('moi e é o os as unha cun pero bo boa comida sitio tamén non do da no na xente moito moita ten hai está estaba foi máis mellor servizo prezo'),
  br: W('ha hag eo ur an al mat kalz ket gant evit met ivez boued plijout brav eus da vez emañ aes'),
  oc: W('es e amb fòrt plan mas una aquel aquela aquesta bon bona pas lo los las son mai tanben ò èra i a fa òc res'),
  co: W('hè u i una assai ma bonu bona ùn ci di cù sò locu manghjà tuttu bellu bella ancu quì più pocu'),
  pl: W('i w nie jest się na z to bardzo że dobre dobry jak ale też miejsce jedzenie obsługa było polecam można tylko'),
  cs: W('je a se na velmi to není jsme dobré dobrý ale jídlo místo bylo také obsluha doporučuji jsem jako'),
  sk: W('je a sa na veľmi to nie sme dobré dobrý ale jedlo miesto bolo tiež obsluha odporúčam som ako'),
  sl: W('je in zelo ni so da dobro dobra hrana ampak tudi mesto bilo priporočam smo kot'),
  hr: W('je i vrlo jako nije su dobro dobra hrana ali mjesto bilo preporučujem tko što kruh također'),
  bs: W('je i vrlo jako nije su dobro dobra hrana ali mjesto bilo preporučujem ko šta hljeb također'),
  sr: W('je i veoma jako nije su dobro dobra hrana ali mesto bilo preporučujem ko šta hleb takođe'),
  hu: W('a az és nem nagyon egy van hogy is jó de finom étel hely volt nagy kicsit ajánlom kedves kiszolgálás'),
  ro: W('și în foarte este nu cu la pe mâncare bun bună dar sunt loc un o fost recomand și-am servire'),
  et: W('ja on väga ei see hea aga toit koht ka oli soovitan teenindus kõik'),
  fi: W('ja on erittäin todella ei hyvä ruoka paikka mutta oli se myös hyvää suosittelen palvelu kiva'),
  lv: W('un ir ļoti nav labs laba bet ēdiens vieta arī bija iesaku apkalpošana'),
  lt: W('ir labai yra ne geras gera bet maistas vieta taip pat buvo rekomenduoju aptarnavimas'),
  mt: W('il u ħafna huwa mhux tajjeb ikel post imma tal ta li kien'),
  ga: W('agus an na tá bhí go maith bia áit ach sé é an-mhaith freisin'),
  cy: W('a y yr yn ac mae roedd bwyd da iawn ond lle hefyd gwych'),
  da: W('og er meget ikke det god godt mad men også til en et jeg vi var rigtig hyggeligt sted'),
  no: W('og er veldig ikke det god godt mat men også til en et jeg vi var hyggelig sted'),
  sv: W('och är mycket inte det bra mat men också till en ett jag vi var god gott trevligt ställe'),
  is: W('og er mjög ekki það góður gott matur en líka ég við var staður'),
  lb: W('an ass net den d mat gutt ganz ech mir war och awer iessen flott'),
  sq: W('dhe është shumë nuk mirë ushqim por një të në me ishte vend'),
  tr: W('ve çok bir bu değil güzel yemek ama için da de ile iyi yer harika'),
};

/** Letters only a few of these languages (or of all European ones) use: split between those that do. */
const LETTERS: Partial<Record<ExtraLang, string>> = {
  ca: 'àèòç·ï',
  gl: 'ñ',
  oc: 'òàç',
  co: 'ùì',
  pl: 'ąęłńśźż',
  cs: 'ěřůčšž',
  sk: 'ľĺŕôčšž',
  sl: 'čšž',
  hr: 'čćšžđ',
  bs: 'čćšžđ',
  sr: 'čćšžđ',
  hu: 'őű',
  ro: 'ăâîșțşţ',
  et: 'õ',
  lv: 'āēīūģķļņ',
  lt: 'ąęėįųū',
  mt: 'ċġħż',
  cy: 'ŵŷ',
  da: 'æøå',
  no: 'æøå',
  sv: 'å',
  is: 'þðæ',
  lb: 'ë',
  sq: 'ë',
  tr: 'ğış',
};

/** Spellings typical of one language (each match counts once, at most 3). */
const SHAPES: Partial<Record<ExtraLang, RegExp>> = {
  eu: /\b\p{L}*(?:tx|tz)\p{L}*|\b\p{L}{3,}(?:ak|ek|tik|rekin|tzen|tzea|ean|aren|ko)\b/giu,
  br: /c['’]h|\b(?:n['’]eo|ez)\b/giu,
  co: /ghj|chj/giu,
  ca: /l·l/giu,
  gl: /\bx[aeiouáéíóú]\p{L}+/giu,
  oc: /\b\p{L}+(?:ament|ariá|ièra|èri)\b|\blh\p{L}|\bnh\p{L}|\p{L}nh\p{L}/giu,
  cy: /\b\p{L}*(?:dd|ll|ff)\p{L}*w\b|\bdd/giu,
  ga: /\b(?:bh|mh|dh|gc|bp|n-)\p{L}/giu,
  fi: /\p{L}*(?:ää|öö|yy)\p{L}*|\b\p{L}{3,}(?:ssä|llä|stä)\b/giu,
  et: /\b\p{L}*õ\p{L}*/giu,
  hu: /\b\p{L}*(?:gy|zs)\p{L}*|\b\p{L}{3,}(?:ban|ben|nak|nek|ból|ből)\b/giu,
  pl: /\b\p{L}*(?:rz|sz|cz|dz)\p{L}*(?:ie|ego|ach)\b/giu,
  lb: /\b(?:ech|eis|ëch)\b/giu,
  sq: /\b\p{L}*(?:dh|xh|gj|sh)\p{L}*ë\b/giu,
  mt: /\b(?:il|ix|is|it|in|id|ir|iz|iċ|iż)-\p{L}/giu,
};

/** How many languages (here or in detect.ts) list a word or a letter: shared ones count as a fraction. */
export function scoreExtra(text: string, shared: (word: string) => number): Record<ExtraLang, number> {
  const scores = Object.fromEntries(EXTRA_LANGS.map((l) => [l, 0])) as Record<ExtraLang, number>;
  const lower = text.toLowerCase().slice(0, 5000);
  const tokens = lower.split(/[^\p{L}·'’-]+/u).flatMap((t) => t.split(/['’]/u)).filter(Boolean);
  for (const tok of tokens) {
    const langs = INDEX.get(tok);
    if (!langs) continue;
    const n = langs.length + shared(tok);
    for (const l of langs) scores[l] += 1 / n;
  }
  for (const ch of lower) {
    const langs = LETTER_INDEX.get(ch);
    if (!langs) continue;
    for (const l of langs) scores[l] += 0.5 / langs.length;
  }
  for (const l of EXTRA_LANGS) {
    // At most 3 points from letters (a long text full of "ž" does not make it Slovak rather than Czech).
    const re = SHAPES[l];
    if (re) scores[l] += Math.min(3, (lower.match(re) ?? []).length * 0.75);
  }
  return scores;
}

const INDEX = new Map<string, ExtraLang[]>();
for (const l of EXTRA_LANGS) for (const w of new Set(WORDS[l])) INDEX.set(w, [...(INDEX.get(w) ?? []), l]);
const LETTER_INDEX = new Map<string, ExtraLang[]>();
for (const l of EXTRA_LANGS) for (const ch of new Set(LETTERS[l] ?? '')) LETTER_INDEX.set(ch, [...(LETTER_INDEX.get(ch) ?? []), l]);

/**
 * The language of a Cyrillic text, by the letters only one of them uses: Ukrainian (і ї є ґ),
 * Belarusian (ў, or і with ы), Macedonian (ѓ ќ ѕ), Serbian (ђ ћ џ ј љ њ without Macedonian letters),
 * Russian (ы э ё), Bulgarian (ъ before a consonant or at the end of a word). Null: only the
 * translation source can tell ("Много добро место" is Bulgarian, Macedonian or Serbian).
 */
export function cyrillicLang(t: string): string | null {
  if (/ў/iu.test(t)) return 'be';
  if (/[ѓќѕ]/iu.test(t)) return 'mk';
  if (/[ђћџјљњ]/iu.test(t)) return 'sr';
  if (/[їєґ]/iu.test(t)) return 'uk';
  // Belarusian has both "і" and "ы"; Ukrainian never "ы", Russian never "і".
  if (/і/iu.test(t)) return /[ыэ]/iu.test(t) ? 'be' : 'uk';
  if (/[ыэё]/iu.test(t)) return 'ru';
  // Russian writes "ъ" only before е, ё, ю, я; Bulgarian before consonants too ("къща", "сън").
  if (/ъ(?:[бвгджзклмнпрстфхцчшщ]|$|[^\p{L}])/imu.test(t)) return 'bg';
  return null;
}
