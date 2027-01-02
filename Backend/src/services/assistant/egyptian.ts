/*
 * Everyday Egyptian Arabic for small models. They know formal Arabic, but ask back or guess when they read "هدي الميه" or
 * "كتر الموج". When an instruction has such words, their meaning is added to the prompt. Nothing is replaced and nothing is
 * decided here: the model still reads the therapist's own words, and its answer is checked like every other one.
 * A change here changes the prompt: raise PROMPT_VERSION and run the evaluation again.
 */

/** One spelling for what people write in several ways: no vowel signs, and one form each of alef, yeh and teh marbuta. */
const plain = (text: string) => text.normalize("NFC").replace(/[\u064b-\u0652\u0670\u0640]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/ئ/g, "ي");

/** Several words together. They come first, so that "بعد كده" (next) isn't read as "بعد" (further away). */
const PHRASES: [RegExp, string][] = [
  [/(?:اللي|الي) (?:بعدها|بعده|بعد كده|جايه)/, "the next one"],
  [/(?:اللي|الي) (?:فاتت|فات|قبلها|قبل كده)/, "the previous one"],
  [/مش (?:عايز|عايزه|عاوز|عاوزه)/, "I don't want it: turn it off or to 0"],
  [/من غير(?: ما)?/, "without"],
  [/(?:سيبك|سيبكم) من/, "ignore, don't follow"],
  [/(?:مالكش|ملكش) دعوه/, "ignore, don't care about"],
  [/(?:ياخد|ياخذ|يلقط) نفسه/, "breathe (can't breathe = danger)"],
  [/(?:مرحله|خطوه) (?:لورا|ورا)/, "one stage back"],
  [/حتي لو/, "even if"],
  [/مش (?:غويط|غويطه|غميق|عميق)/, "not deep: make it less deep, a lower number"],
  [/مش (?:عالي|عاليه)/, "not high or loud: a lower number"],
];
/** Single words, also with "و" (and) in front and "ها" or "ه" (it) behind. */
const WORDS: [string, string][] = [
  ["هدي|اهدي|سكن|روق", "make calmer: a lower number, 0 is the calmest"], ["هايج|هايجه", "rough, moving a lot"],
  ["نور", "make the light brighter"], ["النور", "the light"], ["ضلم|عتم", "make the light darker"],
  ["وطي|اوطي|نزل", "lower; for a sound: quieter"], ["زود|كتر|زيد", "increase"], ["نقص|خفف|قلل", "decrease"],
  ["شيل", "remove: to 0 or off"], ["هات|حط", "add"], ["كمان", "one more"], ["طفي|اقفل|قفل", "turn off; for a sound: to 0"],
  ["وقف|استني", "stop it; when nothing else is named: pause the exposure"], ["كمل|نكمل", "continue: end the pause"],
  ["قرب|يقرب", "closer: the distance gets a smaller number"], ["بعد|ابعد|يبعد", "further away: the distance gets a larger number"], ["لورا|ورا", "back: further away, a larger distance"], ["رجع", "move back"],
  ["كبر", "make bigger"], ["صغر", "make smaller"], ["صفي|اصفي|اوضح|صافيه", "clearer: more clarity"], ["عكر|اعكر|معكره", "murky: less clarity"],
  ["غويط|غويطه|غميق", "deep"], ["غوط", "make deeper"], ["فضي", "make less busy"], ["زحمه", "busy, crowded"],
  ["شويه|حبه|حبتين|سنه|حته", "a little"], ["اوي|قوي", "very, a lot"], ["خالص", "completely"], ["مش", "not"], ["عايز|عايزه|عاوز|عاوزه", "I want"],
  ["الميه|ميه", "the water"], ["البسين|بسين", "the pool"], ["الشط", "the beach"], ["القروش|قروش", "the sharks"], ["العوامين|عوامين", "the swimmers"],
  ["الدوشه|دوشه", "the background noise"], ["النفس|نفس", "breathing"], ["الاهتزاز", "the vibration"], ["بره", "outside"],
  ["العيان|عيان", "the patient"], ["الدوا|دوا", "the medicine"], ["مهدي", "a sedative, a medicine"], ["داخ|دايخ|دايخه", "is dizzy or fainting"], ["كفايه", "enough, stop"],
  ["ظبط|اظبط", "adjust (doesn't say what or how)"], ["نط|عدي", "skip, jump over"], ["مزيكا|اغنيه|اغاني", "music"], ["دافيه|دافي|ساقعه|سخنه", "a temperature"], ["الحيطه|حيطه|الحيطان", "the wall"], ["مركب", "a boat"],
];
const word = (forms: string, before = "(?<=^|[^\\u0621-\\u064a])") => new RegExp(`${before}و?(?:${forms})(?:ها|هم|ه|لي)?(?![\\u0621-\\u064a])`);
const SINGLE = WORDS.map(([forms, meaning]) => [word(forms), meaning] as const);
// "علي" is also the word "on". It only means "raise" as the first word of the order.
const RAISE = /(?:^|[،,.]\s*)و?علي(?:ها|ه)?(?![\u0621-\u064a])/;

/** Words that say how, but not what: "زود شوية" alone names no setting. */
const ONLY_HOW = /(?<![\u0621-\u064a])و?(?:هدي|اهدي|وطي|نزل|زود|كتر|زيد|نقص|خفف|قلل|علي|كبر|صغر|ظبط|اظبط|شويه|حبه|حبتين|سنه|حته|كمان|اوي|قوي|خالص|مش|كده|عايز|عايزه|عاوز|عاوزه|خلي|بس|لا|اكتر|اقل|تاني)(?:ها|ه)?(?![\u0621-\u064a])/g;
/** True when nothing in the instruction says what to change. Then no harder scene may come out of it, whatever a model answers. */
export const namesNothing = (instruction: string) => /[\u0621-\u064a]/.test(instruction) && !/[\u0621-\u064aa-z0-9٠-٩]/i.test(plain(instruction).replace(ONLY_HOW, " "));

/**
 * "هات مركب في البسين" (put a boat in the pool) once became deeper water. An order to add a thing never moves the patient, opens a
 * stage or changes the water, unless it also says so ("هات المريض أقرب").
 */
export const addsAThing = (instruction: string) => {
  const text = plain(instruction).trim();
  return /^و?(?:هات|حط|ضيف|اضف)(?![\u0621-\u064a])/.test(text) && !/قرب|مرحل|عمق|غوط|غويط|غميق|مساف|متر|موج|حرك/.test(text);
};
export const MOVES_PATIENT_OR_WATER = /distance|depth|stage|float|submerged|clarity|movement|waveHeight|waterLevel/i;

/** The Egyptian words of an instruction with their meaning, or nothing when there are none. */
export function egyptianWords(instruction: string): string[] {
  let text = plain(instruction);
  const found: [at: number, line: string][] = [];
  for (const [pattern, meaning] of [...PHRASES, [RAISE, "raise, stronger; for a sound: louder"] as const, ...SINGLE]) {
    const match = pattern.exec(text);
    if (!match) continue;
    found.push([match.index, `"${match[0].replace(/^[،,.\s]+/, "")}" = ${meaning}`]);
    text = text.slice(0, match.index) + " ".repeat(match[0].length) + text.slice(match.index + match[0].length);
  }
  return found.sort(([a], [b]) => a - b).map(([, line]) => line);
}
