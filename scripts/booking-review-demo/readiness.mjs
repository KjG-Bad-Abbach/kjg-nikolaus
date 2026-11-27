/** @returns {Promise<void>} */
export async function checkPortal(frontendUrl, account, request) {
  const loginUrl = `${frontendUrl}/admin/login`;
  const post = (password) =>
    request(loginUrl, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Accept: 'text/html',
        Origin: frontendUrl,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ identifier: account.identifier, password }),
      signal: AbortSignal.timeout(15000),
    });
  const wrong = await post('synthetic-wrong-password');
  if (wrong.status !== 400)
    throw new Error(`Wrong-credential login rejection failed (${wrong.status})`);
  const response = await post(account.password);
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  if (
    response.status !== 303 ||
    response.headers.get('location') !== '/admin' ||
    !cookie.includes('auth_token=') ||
    !cookie.includes('auth_refresh=')
  )
    throw new Error(
      `Required frontend login failed (${response.status}); inspect frontend/backend logs`,
    );
  let protectedError;
  try {
    const protectedResponse = await request(`${frontendUrl}/admin`, {
      redirect: 'manual',
      headers: { Accept: 'text/html', Cookie: cookie },
      signal: AbortSignal.timeout(15000),
    });
    const body = await protectedResponse.text();
    if (
      protectedResponse.status !== 200 ||
      !body.includes(account.identifier) ||
      body.includes('name="password"')
    )
      throw new Error(
        `Protected admin readiness failed (${protectedResponse.status}); login page/redirect is not ready`,
      );
  } catch (error) {
    protectedError = error;
  }
  const logout = await request(`${frontendUrl}/admin/logout`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Cookie: cookie, Origin: frontendUrl },
    signal: AbortSignal.timeout(15000),
  });
  if (logout.status !== 303 || logout.headers.get('location') !== '/admin/login')
    throw new Error('Readiness session logout failed');
  if (protectedError) throw protectedError;
}
