import { nameWords } from "./name-variants.js";

// One spelling of each quotation mark. A single mark around words is one too
// ('Bob'); an apostrophe in a word ("O'Brien") is not, and goes.
function withOneQuote(text: string): string {
  return text
    .replace(/[“”„«»″]/g, '"')
    .replace(/[’‘`]/g, "'")
    .replace(/(^|[\s,([])'([^']+)'(?=$|[\s,.;)\]])/g, '$1"$2"')
    .replace(/'/g, "");
}

/** Whether the text has a mark or word that can join two people or add a nickname. */
export function canNameSeveral(text: string): boolean {
  return (
    /[&/;"()[\]{}]/.test(withOneQuote(text)) || nameWords(text).includes("and")
  );
}

/**
 * Texts with the same key ask the same question. Capitals, accents, spaces and
 * punctuation make no difference, except the marks that can separate people or
 * add a nickname.
 */
export function textKey(text: string): string {
  return withOneQuote(text)
    .split(/([,&/;"()[\]{}])/)
    .flatMap((part, index) => (index % 2 === 1 ? [part] : nameWords(part)))
    .join(" ");
}
