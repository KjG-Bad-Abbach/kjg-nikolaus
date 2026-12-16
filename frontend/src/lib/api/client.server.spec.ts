/**
 * Server-side unit tests for API client
 * Tests server-side code paths (when typeof window === 'undefined')
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getServerApiConfig } from '$lib/server/config';
import { sendRequest } from './client';

vi.mock('$lib/server/config', () => ({ getServerApiConfig: vi.fn() }));

describe('API client (server-side)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(getServerApiConfig).mockReset().mockReturnValue({
      externalApiToken: '',
      internalApiBaseUrl: 'https://internal.example.com',
    });
  });

  it('sendRequest_RuntimeConfigurationSet_Expect_RuntimeOverridesWithoutTokenLogging', async () => {
    // Arrange
    vi.mocked(getServerApiConfig).mockReturnValue({
      externalApiToken: 'runtime-token',
      internalApiBaseUrl: 'https://runtime.example.com',
    });
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: 'test' }) });

    // Act
    await sendRequest({ url: 'test' });

    // Assert
    expect(global.fetch).toHaveBeenCalledExactlyOnceWith(
      'https://runtime.example.com/api/test',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer runtime-token' }),
      }),
    );
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('SendRequest_RuntimeToken_Expect_ServerBearerToken', async () => {
    // Arrange
    vi.mocked(getServerApiConfig).mockReturnValue({
      externalApiToken: 'env-token-123',
      internalApiBaseUrl: 'https://internal.example.com',
    });

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: 'test' }),
    });

    // Act
    await sendRequest({ url: 'test' });

    // Assert
    expect(global.fetch).toHaveBeenCalledWith(
      'https://internal.example.com/api/test',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer env-token-123',
        }),
      }),
    );
  });

  it('SendRequest_ChangedRuntimeConfig_Expect_FreshOriginAndTokenForEachRequest', async () => {
    // Arrange
    vi.mocked(getServerApiConfig)
      .mockReturnValueOnce({
        externalApiToken: 'first-public-token',
        internalApiBaseUrl: 'https://first-internal.example.com',
      })
      .mockReturnValueOnce({
        externalApiToken: 'second-public-token',
        internalApiBaseUrl: 'https://second-internal.example.com',
      });

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: 'test' }),
    });

    // Act
    await sendRequest({ url: 'test' });
    await sendRequest({ url: 'test' });

    // Assert
    expect(getServerApiConfig).toHaveBeenCalledTimes(2);
    for (const [index, name] of ['first', 'second'].entries()) {
      expect(global.fetch).toHaveBeenNthCalledWith(
        index + 1,
        `https://${name}-internal.example.com/api/test`,
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: `Bearer ${name}-public-token` }),
        }),
      );
    }
  });

  it('should handle hook being null when window is undefined', async () => {
    // Arrange
    // In server environment, hook should be null (no window.__bookingTestApi)
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: 'test' }),
    });

    // Act
    const result = await sendRequest({ url: 'test' });

    // Assert
    expect(result).toEqual({ data: 'test' });
    expect(global.fetch).toHaveBeenCalled();
  });

  it('should handle errors with missing error.message', async () => {
    // Arrange
    // Create an error without a message property
    const errorWithoutMessage = Object.create(Error.prototype);
    errorWithoutMessage.toString = () => 'Custom error string';

    global.fetch = vi.fn().mockRejectedValue(errorWithoutMessage);

    // Act
    const result = sendRequest({ url: 'test' });

    // Assert
    await expect(result).rejects.toMatchObject({
      message: 'Ein Fehler ist aufgetreten. Bitte versuche es erneut.',
      body: expect.objectContaining({
        message: expect.stringContaining('Custom error'),
      }),
    });
  });

  it('SendRequest_MissingInternalConfiguration_Expect_GenericFailureBeforeDispatch', async () => {
    // Arrange
    vi.mocked(getServerApiConfig).mockImplementation(() => {
      throw new Error('Internal API configuration is required');
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    global.fetch = vi.fn();

    // Act
    const result = sendRequest({ url: 'test' });

    // Assert
    await expect(result).rejects.toMatchObject({
      message: 'Internal API configuration is required',
    });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain('https://internal.example.com');
  });
});
