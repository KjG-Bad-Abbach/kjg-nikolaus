/** Install the policy before any email content; unknown wrappers must never enter the frame. */
export function isolateEmailHtml(html: string): string {
  // Non-HTML whitespace can make the parser open <body> before the policy is installed.
  const prelude =
    /^[\t\n\f\r ]*<!doctype html>[\t\n\f\r ]*<html lang="de">[\t\n\f\r ]*<head>/i.exec(html);
  if (!prelude) throw new Error('Die E-Mail-Vorschau konnte nicht sicher dargestellt werden.');

  const policy =
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
  return `${prelude[0]}<meta http-equiv="Content-Security-Policy" content="${policy}">${html.slice(prelude[0].length)}`;
}
