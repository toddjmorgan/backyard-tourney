const { apiRequest } = require('../client');

describe('apiRequest', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  test('throws a distinct, catchable offline error when fetch itself rejects (network failure)', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('Network request failed'));

    let caught;
    try {
      await apiRequest('/events/1');
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeDefined();
    expect(caught.isOffline).toBe(true);
    expect(caught.message).toMatch(/offline/i);
  });

  test('throws a plain (non-offline) error, with the server message, on an HTTP error response', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: () => Promise.resolve({ error: 'joinCode and name are required' }),
    });

    let caught;
    try {
      await apiRequest('/events/1/join', { method: 'POST', body: {} });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeDefined();
    expect(caught.isOffline).toBeFalsy();
    expect(caught.message).toBe('joinCode and name are required');
  });

  test('resolves normally with parsed JSON on a successful response', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ ok: true }),
    });

    const data = await apiRequest('/events/1');
    expect(data).toEqual({ ok: true });
  });
});
