// What an AI account is called where there is little room (docs/design/redesign/accounts-settings.md
// 2.10).

/** The vendor's word that new labels start with. */
const VENDOR = /^claude\s+(?=\S)/iu;

/** The letter of an account's avatar: the first one of its label, the vendor's word aside. */
export function accountLetter(label: string): string {
  const name = label.trim().replace(VENDOR, '');
  const letter = [...name].find((c) => /[\p{L}\p{N}]/u.test(c)) ?? [...name][0];
  return letter ? letter.toLocaleUpperCase() : '?';
}
