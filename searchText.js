// Forgiving (non-verbatim) search: text is turned into a canonical form so that variants match.
// Ignores case, accents, punctuation and hyphens, and unifies contractions ("don't" = "do not"),
// numbers ("twenty-four" = "24", "1,000" = "1000") and British spellings ("colour" = "color").
// Cues are stored in this form (search_text); queries are converted the same way.
import {
  CONTRACTIONS,
  CONTRACTION_ENDINGS,
  NUMBER_WORDS,
  TENS_WORDS,
  SCALE_WORDS,
  BRITISH_SPELLINGS,
} from "./searchWords.js";

// A word (inner apostrophes allowed: "don't") or a comma-grouped number ("1,000").
// Everything between words is punctuation / whitespace and is ignored.
const WORD =
  /\d{1,3}(?:,\d{3})+(?!\d)|[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu;
const BRITISH_STEM = new RegExp(
  `^(?:${[...BRITISH_SPELLINGS.keys()].sort((a, b) => b.length - a.length).join("|")})`,
);

// ------------------------------[ WORDS ]------------------------------ //
// Only Latin accents (café → cafe); Japanese dakuten etc. are kept.
const stripAccents = (word) =>
  word
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC");

// "don't" → "do not". Returns the word unchanged if it isn't a contraction.
const expandContraction = (word) => {
  if (CONTRACTIONS.has(word)) return CONTRACTIONS.get(word);
  const ending = CONTRACTION_ENDINGS.find(
    ([short]) => word.endsWith(short) && word.length > short.length,
  );
  if (!ending) return word;
  const [short, full] = ending;
  return `${word.slice(0, -short.length)} ${full}`;
};

const toAmericanSpelling = (word) =>
  word.replace(BRITISH_STEM, (stem) => BRITISH_SPELLINGS.get(stem));

// One word → its canonical word(s): "Don't" → ["do", "not"], "Colours" → ["colors"], "1,000" → ["1000"].
const normalizeWord = (word) =>
  expandContraction(stripAccents(word.toLowerCase()).replace(/’/g, "'"))
    .split(" ")
    .map((part) => toAmericanSpelling(part.replace(/[',]/g, "")))
    .filter(Boolean);

// ------------------------------[ NUMBERS ]------------------------------ //
// Each reader takes the words and a start index, and returns { value, end } or null.
const skipAnd = (words, i) => (words[i] === "and" ? i + 1 : i);

// 0 - 99: "seven", "seventeen", "seventy", "seventy seven".
const readTens = (words, i) => {
  if (NUMBER_WORDS.has(words[i])) {
    return { value: NUMBER_WORDS.get(words[i]), end: i + 1 };
  }
  if (!TENS_WORDS.has(words[i])) return null;
  const tens = TENS_WORDS.get(words[i]);
  const unit = NUMBER_WORDS.get(words[i + 1]);
  return unit >= 1 && unit <= 9
    ? { value: tens + unit, end: i + 2 }
    : { value: tens, end: i + 1 };
};

// Adds hundreds: "five hundred", "five hundred and five", "nineteen hundred".
const readHundreds = (words, i) => {
  const head = readTens(words, i);
  if (!head || words[head.end] !== "hundred") return head;
  const rest = readTens(words, skipAnd(words, head.end + 1));
  return {
    value: head.value * 100 + (rest?.value ?? 0),
    end: rest ? rest.end : head.end + 1,
  };
};

// Adds scales: "two million three hundred thousand and one".
const readNumber = (words, i) => {
  let group = readHundreds(words, i);
  if (!group) return null;
  let value = 0;
  let end = i;
  while (group) {
    const scale = SCALE_WORDS.get(words[group.end]);
    value += group.value * (scale ?? 1);
    end = scale ? group.end + 1 : group.end;
    group = scale ? readHundreds(words, skipAnd(words, end)) : null;
  }
  return { value, end };
};

// Replaces number words with digits: "twenty four" → "24". Each number becomes one token.
const joinNumbers = (tokens) => {
  const words = tokens.map((token) => token.text);
  const joined = [];
  for (let i = 0; i < tokens.length; ) {
    const number = readNumber(words, i);
    if (!number) {
      joined.push(tokens[i++]);
      continue;
    }
    const { start } = tokens[i];
    const { end } = tokens[number.end - 1];
    joined.push({ text: String(number.value), start, end });
    i = number.end;
  }
  return joined;
};

// ------------------------------[ TEXT ]------------------------------ //
// Canonical words, each with the span of original text it came from: [{ text, start, end }].
const toSearchTokens = (text) =>
  joinNumbers(
    [...text.matchAll(WORD)].flatMap(({ 0: word, index }) =>
      normalizeWord(word).map((canonical) => ({
        text: canonical,
        start: index,
        end: index + word.length,
      })),
    ),
  );

export const toSearchText = (text) =>
  toSearchTokens(text)
    .map((token) => token.text)
    .join(" ");

// Exact inside a token that kept its length (only case / accents changed), otherwise the token's edge.
const toOriginalOffset = (token, offsetInToken, edge) => {
  if (token.text.length === token.end - token.start) {
    return token.start + offsetInToken;
  }
  return edge === "start" ? token.start : token.end;
};

// Where a canonical query occurs in the original text: { start, end }, or null.
export const findSearchMatch = (text, query) => {
  const tokens = toSearchTokens(text);
  const index = tokens
    .map((token) => token.text)
    .join(" ")
    .indexOf(query);
  if (index === -1) return null;
  const offsets = []; // Where each token begins in the canonical text.
  let offset = 0;
  for (const token of tokens) {
    offsets.push(offset);
    offset += token.text.length + 1;
  }
  const tokenAt = (position) => offsets.findLastIndex((o) => o <= position);
  const first = tokenAt(index);
  const last = tokenAt(index + query.length - 1);
  return {
    start: toOriginalOffset(tokens[first], index - offsets[first], "start"),
    end: toOriginalOffset(
      tokens[last],
      index + query.length - offsets[last],
      "end",
    ),
  };
};
