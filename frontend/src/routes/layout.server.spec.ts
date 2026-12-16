import type { LayoutServerLoadEvent } from './$types';
import { afterEach, expect, it, vi } from 'vitest';
import { load } from './+layout.server';

vi.mock('$env/dynamic/public', () => ({ env: process.env }));

afterEach(() => vi.unstubAllEnvs());

it.each([undefined, '', 'public-"\\\n</script><script>runtimeProbe = true</script>'])(
  'Load_PublicRuntimeValue%s_Expect_OnlyExplicitPublicFields',
  async (value) => {
    // Arrange
    vi.stubEnv('PUBLIC_EXTERNAL_API_BASE_URL', value);
    vi.stubEnv('PUBLIC_EXTERNAL_API_TOKEN', value);
    vi.stubEnv('INTERNAL_API_BASE_URL', 'http://private-server.test');
    vi.stubEnv('JWT_SECRET', 'private-jwt-secret');
    vi.stubEnv('SERVER_ONLY_TOKEN', 'private-server-token');

    // Act
    const data = await load({} as LayoutServerLoadEvent);

    // Assert
    expect(data).toEqual({
      publicConfig: { externalApiBaseUrl: value ?? '', externalApiToken: value ?? '' },
    });
  },
);
