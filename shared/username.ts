/**
 * The ONE definition of a valid username — imported by both sign-up pages
 * and both server endpoints, so the rule can never drift between them.
 *
 *   - starts with a letter (upper or lower case)
 *   - 3–39 characters
 *   - letters, digits, `-` and `_` after that
 *
 * Lower and upper case are both allowed, but names are matched
 * case-insensitively for look-ups and sign-in (see primaryForLoginIdentifier).
 */
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 39;
export const USERNAME_RE = /^[A-Za-z][A-Za-z0-9_-]{2,38}$/;

export function isValidUsername(name: string): boolean {
  return USERNAME_RE.test(name);
}

/** Server-side error messages (shown verbatim by the forms). */
export const USERNAME_MSG =
  "Username must start with a letter and be 3-39 characters (letters, digits, - and _).";
export const USERNAME_TAKEN_MSG =
  "This username is already taken. Choose another one.";
