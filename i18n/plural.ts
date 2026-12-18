/**
 * Russian plurals have three forms (1 файл, 2 файла, 5 файлов) where English
 * has two, so Russian messages carry one more form than English:
 *   one | few | many            (English: one | other)
 *   zero | one | few | many     (English: zero | one | other)
 */
export function russianPlural(choice: number, choicesLength: number): number {
  const n = Math.abs(choice);
  if (choicesLength >= 4 && n === 0) return 0;
  const offset = choicesLength >= 4 ? 1 : 0;
  // Fewer forms than expected: behave like the default (one | other)
  if (choicesLength - offset < 3) return Math.min(n === 1 ? offset : offset + 1, choicesLength - 1);

  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return offset;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return offset + 1;
  return offset + 2;
}

/**
 * Arabic has six plural categories (zero, one, two, few, many, other), so
 * Arabic messages carry three more forms than English:
 *   one | two | few | many | other            (English: one | other)
 *   zero | one | two | few | many | other     (English: zero | one | other)
 * few is 3-10, many 11-99 (by the last two digits), other 0 and 100, 101...
 */
export function arabicPlural(choice: number, choicesLength: number): number {
  const n = Math.abs(choice);
  if (choicesLength >= 6 && n === 0) return 0;
  const offset = choicesLength >= 6 ? 1 : 0;
  // Fewer forms than expected: behave like the default (one | other)
  if (choicesLength - offset < 5) return Math.min(n === 1 ? offset : offset + 1, choicesLength - 1);

  const mod100 = n % 100;
  if (n === 1) return offset;
  if (n === 2) return offset + 1;
  if (mod100 >= 3 && mod100 <= 10) return offset + 2;
  if (mod100 >= 11 && mod100 <= 99) return offset + 3;
  return offset + 4;
}
