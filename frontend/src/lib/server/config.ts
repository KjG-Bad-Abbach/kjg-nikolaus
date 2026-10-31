import { env as privateEnv } from '$env/dynamic/private';
import { env as publicEnv } from '$env/dynamic/public';

export interface ServerApiConfig {
  internalApiBaseUrl: string;
  externalApiToken: string;
}

export function getServerApiConfig(): ServerApiConfig {
  const internalApiBaseUrl = privateEnv.INTERNAL_API_BASE_URL?.trim();
  if (!internalApiBaseUrl) throw new Error('Internal API configuration is required');
  return {
    internalApiBaseUrl,
    externalApiToken: publicEnv.PUBLIC_EXTERNAL_API_TOKEN || '',
  };
}
