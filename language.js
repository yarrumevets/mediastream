// Language tags, and detecting which language a text is written in.
// Tags are BCP 47 language subtags (ISO 639: "en", "ja", ...). "und" = undetermined.
import { francAll } from "franc";

export const UNDETERMINED_LANGUAGE = "und";
const SAMPLE_CHARS = 20000; // Plenty to detect from; keeps long texts fast.
const MIN_CONFIDENT_CHARS = 200; // Shorter texts are only trusted when the hint agrees.
const HINT_MIN_SCORE = 0.9; // How close (0 - 1) to the best guess the hinted language must score.
const MIN_KANA_RATIO = 0.1; // Share of kana (among kana + kanji) that marks "Chinese" text as Japanese.

// Returns the standard tag for any ISO 639 code or locale ("eng", "en-US" → "en"), or null if it isn't one.
export const toLanguageTag = (code) => {
  if (typeof code !== "string" || !code) return null;
  try {
    return new Intl.Locale(code).language;
  } catch {
    return null;
  }
};

const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const HAN = /\p{Script=Han}/gu;
const countMatches = (text, pattern) => text.match(pattern)?.length ?? 0;

// franc can take kanji-heavy Japanese for Chinese, but only Japanese uses kana.
const isJapanese = (text) => {
  const kana = countMatches(text, KANA);
  return kana > 0 && kana / (kana + countMatches(text, HAN)) >= MIN_KANA_RATIO;
};

// The languages the text could be, best first: [{ language, score }] (best score = 1).
const rankLanguages = (sample) => {
  const japanese = isJapanese(sample);
  return francAll(sample).map(([code, score]) => {
    const language = toLanguageTag(code);
    return { language: language === "zh" && japanese ? "ja" : language, score };
  });
};

// hint: a language code from a filename / metadata, if any. It never decides alone:
// it only settles the result when the text already finds that language likely.
export const detectLanguage = (text, hint) => {
  const sample = text.slice(0, SAMPLE_CHARS);
  const candidates = rankLanguages(sample);
  const best = candidates[0];
  if (!best?.language || best.language === UNDETERMINED_LANGUAGE) {
    return UNDETERMINED_LANGUAGE;
  }
  const hinted = toLanguageTag(hint);
  const textSupportsHint = candidates.some(
    (c) => c.language === hinted && c.score >= HINT_MIN_SCORE,
  );
  if (textSupportsHint) return hinted;
  return sample.length >= MIN_CONFIDENT_CHARS
    ? best.language
    : UNDETERMINED_LANGUAGE;
};
