export interface PublicApiConfig {
  externalApiBaseUrl: string;
  externalApiToken: string;
}

let browserConfig: PublicApiConfig | undefined;
let publicConfig: PublicApiConfig | undefined;

export function initializeBrowserApiConfig(config: PublicApiConfig): boolean {
  const externalApiBaseUrl = config.externalApiBaseUrl.trim();
  if (!externalApiBaseUrl) {
    throw new Error('PUBLIC_EXTERNAL_API_BASE_URL is required');
  }
  // A retry or remount must not discard the token adopted from Config.
  if (
    publicConfig?.externalApiBaseUrl !== externalApiBaseUrl ||
    publicConfig.externalApiToken !== config.externalApiToken
  ) {
    publicConfig = { ...config, externalApiBaseUrl };
    browserConfig = { ...publicConfig };
    return true;
  }
  return false;
}

export function getBrowserApiConfig(): PublicApiConfig {
  if (!browserConfig) {
    throw new Error('Browser API configuration is not initialized');
  }
  return browserConfig;
}

export function adoptBrowserApiToken(token: string | undefined): void {
  const config = getBrowserApiConfig();
  config.externalApiToken ||= token ?? '';
}
