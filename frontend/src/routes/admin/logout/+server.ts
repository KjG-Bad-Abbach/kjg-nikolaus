import type { RequestHandler } from './$types';
import { error, redirect } from '@sveltejs/kit';
import { logoutAdmin } from '$lib/server/adminAuth';

/**
 * Logout endpoint that clears the auth cookie and attempts scoped native revocation.
 */
export const POST: RequestHandler = async (event) => {
  if (event.request.headers.get('origin') !== event.url.origin) {
    error(
      403,
      'Abmelden ist nur über diese Website erlaubt. Lade die Seite neu und versuche es erneut.',
    );
  }
  const confirmed = await logoutAdmin(event);
  // Redirect to login page
  redirect(303, confirmed ? '/admin/login' : '/admin/login?logout=unconfirmed');
};
