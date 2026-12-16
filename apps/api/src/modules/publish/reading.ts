/** Reading time of a post: the one place that counts words (cards, reading page, editor all read this). Vietnamese is written one syllable per word, so the speed is words of text per minute. */
export const WORDS_PER_MINUTE = 200;
/** Same cut as the search copy (`writeLiveCopy`), so the number on a card and on the page is the same. */
const TEXT_CAP = 100_000;

export function readingOf(text: string | null | undefined): { words: number; minutes: number } {
  const words = ((text ?? "").slice(0, TEXT_CAP).match(/[\p{L}\p{N}]+/gu) ?? []).length;
  return { words, minutes: Math.max(1, Math.ceil(words / WORDS_PER_MINUTE)) };
}
