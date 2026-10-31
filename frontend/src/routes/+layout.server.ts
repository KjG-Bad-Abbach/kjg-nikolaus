import { env } from '$env/dynamic/public';
import type { LayoutServerLoad } from './$types';

// Page data uses HTML-safe serialization; never forward the server configuration object.
export const load: LayoutServerLoad = () => ({
  publicConfig: {
    externalApiBaseUrl: env.PUBLIC_EXTERNAL_API_BASE_URL ?? '',
    externalApiToken: env.PUBLIC_EXTERNAL_API_TOKEN ?? '',
  },
});
