/**
 * Word codes and phrases pasted from anywhere (the 6-word device code, the 12 words): a numbered
 * or bulleted list, one word per line, commas, extra spaces, capitals. List words are letters
 * only, so numbers, bullets and punctuation around them are dropped.
 */

/** The words of `text`, lowercased, without list numbers ("1." "1)" "1-") or bullets. */
export function wordsFromText(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[\s,;]+/)
    .flatMap((t) => t.replace(/^[([]?\d+[.):\]-]*/, '').split(/[-–—•·*]+/))
    .map((t) => t.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''))
    .filter(Boolean);
}

/** The same words joined by single spaces ("w1 w2 w3 …"). */
export function cleanWordText(text: string): string {
  return wordsFromText(text).join(' ');
}

/** Did this change paste text (more than one character at once, or a line break)? */
export function looksPasted(before: string, after: string): boolean {
  return after.length - before.length > 1 || (after.includes('\n') && !before.includes('\n'));
}
