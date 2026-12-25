// ADR 0013 — prefixed random IDs, e.g. "usr_k3j9x0q2m8v7c1b4n6z5"
const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
const ID_LENGTH = 20;

export const ID_PREFIXES = {
  user: "usr",
  identity: "idn",
  root: "rot",
  session: "ses",
  apiToken: "tok",
  space: "spc",
  collection: "col",
  scene: "scn",
  note: "nte",
  audit: "aud",
  group: "grp",
  link: "lnk",
  version: "ver",
  template: "tpl",
  sceneLink: "slk",
  commentThread: "cth",
  comment: "cmt",
  notification: "ntf",
  bookmark: "bmk",
  embedLink: "emb",
  workshopVote: "wsv",
  pdfDoc: "pdf",
  pdfAnnotation: "pan",
  reviewCard: "rvc",
  gitBinding: "git",
} as const;

export type IdKind = keyof typeof ID_PREFIXES;

export function newId(kind: IdKind): string {
  // rejection sampling keeps the distribution uniform (256 is not a multiple of 36)
  const max = 256 - (256 % ALPHABET.length);
  let out = "";
  while (out.length < ID_LENGTH) {
    const bytes = crypto.getRandomValues(new Uint8Array(ID_LENGTH * 2));
    for (const b of bytes) {
      if (b < max) out += ALPHABET[b % ALPHABET.length];
      if (out.length === ID_LENGTH) break;
    }
  }
  return `${ID_PREFIXES[kind]}_${out}`;
}

export function isId(kind: IdKind, value: string): boolean {
  return new RegExp(`^${ID_PREFIXES[kind]}_[0-9a-z]{${ID_LENGTH}}$`).test(value);
}
