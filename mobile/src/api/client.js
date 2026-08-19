const BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL || 'http://localhost:3000/api/v1';

async function apiRequest(path, { method = 'GET', body, token } = {}) {
  let res;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    // fetch itself rejected — no network, not a server response — so this is
    // distinct from an HTTP error response (which already throws below with
    // a server-provided message). Polling screens catch `isOffline` to keep
    // showing cached data instead of clearing it.
    const offlineError = new Error('You appear to be offline. Check your connection and try again.');
    offlineError.isOffline = true;
    throw offlineError;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed: ${res.status}`);
  return data;
}

module.exports = { apiRequest };
