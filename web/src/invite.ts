/** Codes and invite links: what people type, what the page sends and what it says back. No network here. */

export type CodeKind = 'invite' | 'approval';

/**
 * What a person typed or pasted, as a code. Spaces, dashes and case do not matter, and a whole invite
 * link works. 8 letters or digits is an invite and 16 an approval code; anything else is not sent,
 * because every wrong code counts against the person.
 */
export function readCode(raw: string): { kind: CodeKind; code: string } | null {
  const inLink = /#\/join\/([^\s?&]*)/.exec(raw);
  let text = inLink ? inLink[1] : raw;
  try {
    text = decodeURIComponent(text);
  } catch {
    // Not encoded after all.
  }
  const code = text.replace(/[^0-9a-z]/gi, '').toUpperCase();
  return code.length === 8 ? { kind: 'invite', code } : code.length === 16 ? { kind: 'approval', code } : null;
}

export const CODE_RULE = 'An invite has 8 letters or digits, and an approval code has 16.';

/** XXXX-XXXX, for reading aloud and typing. */
export const showCode = (code: string): string => code.replace(/(.{4})(?!$)/g, '$1-');

/** Puts text on the clipboard. False where the page may not, and then the person has to copy it by hand. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard || !isSecureContext) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The page's own address with the code in the hash, so the code never reaches a web server. */
export const inviteLink = (code: string): string => `${location.origin}${location.pathname}#/join/${code}`;

/** The invite in a link opened by hash, or null if the hash is not an invite or its code is not 8 characters. */
export function codeInHash(hash: string): { code: string } | null | 'bad' {
  const m = /^#\/join\/(.*)$/.exec(hash);
  if (!m) return null;
  const read = readCode(`#/join/${m[1]}`);
  return read?.kind === 'invite' ? { code: read.code } : 'bad';
}

const WRONG_INVITE = 'That invite is not right, or it was replaced. Ask your friend for a new one.';
const WRONG_APPROVAL = 'That approval code is not right, or it was already used or has run out. Ask the owner for a new one.';
const TOO_MANY = 'Too many wrong codes. Please try again in an hour.';

/** What the person is told for a word the server answered with, other than ok. */
export function inviteProblem(result: string): string {
  switch (result) {
    case 'expired':
      return 'That invite has run out. Ask your friend for a new one.';
    case 'full':
      return 'That drawing is full, so nobody else can join it.';
    case 'too_many':
      return TOO_MANY;
    default:
      return WRONG_INVITE;
  }
}

export const approvalProblem = (result: string): string => (result === 'too_many' ? TOO_MANY : WRONG_APPROVAL);

/** The newest invite made on this phone for each drawing: the server cannot show a code a second time. */
export interface MadeInvite {
  code: string;
  created_at: string;
  expires_at: string;
}

const key = (canvas: string) => `draw.invite.${canvas}`;

export function rememberInvite(canvas: string, invite: MadeInvite): void {
  try {
    localStorage.setItem(key(canvas), JSON.stringify(invite));
  } catch {
    // Storage blocked: the code is shown this once and then reported as made elsewhere.
  }
}

export function rememberedInvite(canvas: string): MadeInvite | null {
  try {
    const v = JSON.parse(localStorage.getItem(key(canvas)) ?? 'null');
    return v && typeof v.code === 'string' && typeof v.created_at === 'string' && typeof v.expires_at === 'string' ? v : null;
  } catch {
    return null;
  }
}
