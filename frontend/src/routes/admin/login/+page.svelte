<script lang="ts">
  import { enhance } from '$app/forms';
  import type { SubmitFunction } from '@sveltejs/kit';
  import type { ActionData } from './$types';

  let { form }: { form: ActionData } = $props();

  let isLoading = $state(false);

  const handleSubmit: SubmitFunction = () => {
    isLoading = true;
    return async ({ result, update }) => {
      if (result.type === 'redirect') {
        // Start a same-site document navigation so reloads after cross-site entry send Strict cookies.
        window.location.replace(result.location);
        return;
      }

      try {
        await update({ reset: false });
      } finally {
        isLoading = false;
      }
    };
  };
</script>

<svelte:head>
  <title>Admin-Anmeldung</title>
</svelte:head>

<div class="flex min-h-screen items-center justify-center bg-gray-100">
  <div class="w-full max-w-md rounded-lg bg-white p-8 shadow-md">
    <h1 class="mb-6 text-center text-2xl font-bold text-gray-900">Admin-Anmeldung</h1>

    <form method="POST" use:enhance={handleSubmit}>
      {#if form?.error && !isLoading}
        <div class="mb-4 rounded border border-red-400 bg-red-100 p-3 text-red-700" role="alert">
          {form.error}
        </div>
      {/if}

      <div class="mb-4">
        <label for="identifier" class="mb-2 block text-sm font-medium text-gray-700">
          E-Mail oder Benutzername
        </label>
        <input
          type="text"
          id="identifier"
          name="identifier"
          required
          disabled={isLoading}
          class="block w-full rounded-md border border-gray-300 px-3 py-2 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 focus:outline-none disabled:bg-gray-100 disabled:text-gray-500"
          placeholder="admin@example.com"
        />
      </div>

      <div class="mb-6">
        <label for="password" class="mb-2 block text-sm font-medium text-gray-700">
          Passwort
        </label>
        <input
          type="password"
          id="password"
          name="password"
          required
          disabled={isLoading}
          class="block w-full rounded-md border border-gray-300 px-3 py-2 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 focus:outline-none disabled:bg-gray-100 disabled:text-gray-500"
          placeholder="••••••••"
        />
      </div>

      <button
        type="submit"
        disabled={isLoading}
        class="w-full rounded-md bg-blue-600 px-4 py-2 text-white hover:bg-blue-700 focus:ring-2 focus:ring-blue-500 focus:outline-none disabled:cursor-not-allowed disabled:bg-gray-400"
      >
        {isLoading ? 'Anmeldung läuft …' : 'Anmelden'}
      </button>
    </form>

    <p class="mt-4 text-center text-sm text-gray-600">KjG-Nikolaus-Verwaltungsbereich</p>
  </div>
</div>
