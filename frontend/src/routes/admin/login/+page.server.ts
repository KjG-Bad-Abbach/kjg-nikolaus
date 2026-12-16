import type { Actions } from './$types';
import { fail, redirect } from '@sveltejs/kit';
import { loginAdmin } from '$lib/server/adminAuth';

const loginError = 'Anmeldung fehlgeschlagen. Prüfe deine Zugangsdaten und versuche es erneut.';

export const actions = {
  default: async (event) => {
    const data = await event.request.formData();
    const identifier = data.get('identifier');
    const password = data.get('password');

    // Validate input
    if (
      typeof identifier !== 'string' ||
      !identifier.trim() ||
      typeof password !== 'string' ||
      !password
    ) {
      return fail(400, { error: loginError });
    }

    // Native throttling applies to both direct and frontend-proxied logins; no caller IP headers are forwarded.
    const result = await loginAdmin(event, identifier.trim(), password);
    if (result !== 'success') {
      return fail(result === 'throttled' ? 429 : 400, {
        error: loginError,
      });
    }

    // Redirect to admin dashboard
    redirect(303, '/admin');
  },
} satisfies Actions;
