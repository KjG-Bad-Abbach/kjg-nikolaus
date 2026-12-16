/**
 * Unit tests for API client
 * @vitest-environment happy-dom
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestApiWarning, sendRequest } from './client';
import { initializeBrowserApiConfig, type PublicApiConfig } from '$lib/config';

it('sendRequest_UninitializedBrowser_Expect_ConfigurationErrorBeforeFetch', async () => {
  // Arrange
  vi.resetModules();
  const { sendRequest: uninitializedRequest } = await import('./client');
  const fetchRequest = vi.fn();
  vi.stubGlobal('fetch', fetchRequest);

  try {
    // Act
    const request = uninitializedRequest({ url: '/api/test' });

    // Assert
    await expect(request).rejects.toMatchObject({
      message: 'Browser API configuration is not initialized',
    });
    expect(fetchRequest).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

describe('API client', () => {
  let publicConfig: PublicApiConfig;
  let configurationCount = 0;

  beforeEach(() => {
    // Clear all mocks before each test
    vi.restoreAllMocks();
    // Reset test hook warning flag
    resetTestApiWarning();
    publicConfig = {
      externalApiBaseUrl: `https://api-${++configurationCount}.example.com`,
      externalApiToken: '',
    };
    initializeBrowserApiConfig(publicConfig);
    if (typeof window !== 'undefined') {
      (window as { __bookingTestApi?: unknown }).__bookingTestApi = undefined;
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('sendRequest', () => {
    it.each([
      {
        state: 'ExplicitOrigin_Expect_ConfiguredRequest',
        externalApiBaseUrl: 'https://api.example.com',
        externalApiToken: '',
        expectedHeaders: {},
      },
      {
        state: 'ExplicitFrontendOrigin_Expect_SameOriginRequest',
        externalApiBaseUrl: window.location.origin,
        externalApiToken: '',
        expectedHeaders: {},
      },
      {
        state: 'ExplicitToken_Expect_AuthenticatedRequest',
        externalApiBaseUrl: 'https://authenticated.example.com',
        externalApiToken: 'public-token',
        expectedHeaders: { Authorization: 'Bearer public-token' },
      },
      {
        state: 'ChangedInput_Expect_PreviousTokenReplaced',
        externalApiBaseUrl: 'https://replacement.example.com',
        externalApiToken: '',
        expectedHeaders: {},
      },
    ])('sendRequest_$state', async ({ externalApiBaseUrl, externalApiToken, expectedHeaders }) => {
      // Arrange
      initializeBrowserApiConfig({
        externalApiBaseUrl: 'https://previous.example.com',
        externalApiToken: 'previous-token',
      });
      initializeBrowserApiConfig({ externalApiBaseUrl, externalApiToken });
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: 'test' }),
      });

      // Act
      await sendRequest({ url: '/api/test' });

      // Assert
      expect(global.fetch).toHaveBeenCalledExactlyOnceWith(`${externalApiBaseUrl}/api/test`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json', ...expectedHeaders },
      });
    });

    it('should send GET request successfully', async () => {
      // Arrange
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: 'test' }),
      });

      // Act
      const result = await sendRequest({ url: 'test' });

      // Assert
      expect(result).toEqual({ data: 'test' });
      expect(global.fetch).toHaveBeenCalledWith(
        `${publicConfig.externalApiBaseUrl}/api/test`,
        expect.objectContaining({
          method: 'GET',
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
          }),
        }),
      );
    });

    it('should include Authorization header when the public token is set', async () => {
      // Arrange
      initializeBrowserApiConfig({ ...publicConfig, externalApiToken: 'test-token-123' });

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: 'test' }),
      });

      // Act
      await sendRequest({ url: 'test' });

      // Assert
      expect(global.fetch).toHaveBeenCalledWith(
        `${publicConfig.externalApiBaseUrl}/api/test`,
        expect.objectContaining({
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
            Authorization: 'Bearer test-token-123',
          }),
        }),
      );
    });

    it('should send POST request with body', async () => {
      // Arrange
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ success: true }),
      });

      const body = { name: 'test' };

      // Act
      await sendRequest({ url: 'test', method: 'POST', body });

      // Assert
      expect(global.fetch).toHaveBeenCalledWith(
        `${publicConfig.externalApiBaseUrl}/api/test`,
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify(body),
        }),
      );
    });

    it('should strip leading slash and api/ prefix from URL', async () => {
      // Arrange
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({}),
      });

      // Act
      await sendRequest({ url: '/api/test' });
      await sendRequest({ url: 'api/test' });
      await sendRequest({ url: '/test' });

      // Assert
      expect(global.fetch).toHaveBeenCalledTimes(3);
      for (const [url, options] of vi.mocked(global.fetch).mock.calls) {
        expect(url).toBe(`${publicConfig.externalApiBaseUrl}/api/test`);
        expect(options).toMatchObject({ method: 'GET' });
      }
    });

    it('should handle validation errors', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        text: async () => JSON.stringify({ error: { name: 'ValidationError' } }),
      });

      await expect(sendRequest({ url: 'test' })).rejects.toEqual({
        message: 'Bitte überprüfe deine Eingaben.',
        status: {
          code: 400,
          text: 'Bad Request',
        },
        body: { error: { name: 'ValidationError' } },
      });
    });

    it('should handle generic errors', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        text: async () => 'Server Error',
      });

      await expect(sendRequest({ url: 'test' })).rejects.toEqual({
        message: 'Ein Fehler ist aufgetreten. Bitte versuche es erneut.',
        status: {
          code: 500,
          text: 'Internal Server Error',
        },
        body: 'Server Error',
      });
    });

    it('should handle network errors', async () => {
      global.fetch = vi.fn().mockRejectedValue(new Error('Network Error'));

      await expect(sendRequest({ url: 'test' })).rejects.toMatchObject({
        message: 'Network Error',
        body: expect.objectContaining({
          message: expect.stringContaining('Error'),
        }),
      });
    });

    it('should use test API hook when available', async () => {
      const mockHandleRequest = vi.fn().mockResolvedValue({ mocked: true });
      (window as { __bookingTestApi?: unknown }).__bookingTestApi = {
        handleRequest: mockHandleRequest,
      };

      const result = await sendRequest({ url: 'test', method: 'POST', body: { data: 'test' } });

      expect(result).toEqual({ mocked: true });
      expect(mockHandleRequest).toHaveBeenCalledWith({
        url: 'test',
        method: 'POST',
        body: { data: 'test' },
        originalUrl: 'test',
      });
    });

    it('should show warning only once for test API hook', async () => {
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      (window as { __bookingTestApi?: unknown }).__bookingTestApi = {
        handleRequest: vi.fn().mockResolvedValue({}),
      };

      await sendRequest({ url: 'test1' });
      await sendRequest({ url: 'test2' });

      expect(consoleSpy).toHaveBeenCalledTimes(1);
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('window.__bookingTestApi override is active'),
      );

      consoleSpy.mockRestore();
    });

    it('should pass through hook errors', async () => {
      const hookError = new Error('Hook Error');
      (window as { __bookingTestApi?: unknown }).__bookingTestApi = {
        handleRequest: vi.fn().mockRejectedValue(hookError),
      };

      await expect(sendRequest({ url: 'test' })).rejects.toBe(hookError);
    });
  });
});
