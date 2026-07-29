export function readAIConfig(documentRef = globalThis.document) {
  const endpoint = documentRef
    ?.querySelector('meta[name="breath-forest-ai-endpoint"]')
    ?.getAttribute('content')
    ?.trim() || '';

  return Object.freeze({
    enabled: Boolean(endpoint),
    endpoint,
    healthEndpoint: endpoint ? `${endpoint.replace(/\/$/, '')}/health` : '',
    timeoutMs: 4_000,
    searchTimeoutMs: 8_500
  });
}

export async function fetchAIHealth({
  healthEndpoint,
  timeoutMs = 1_500,
  fetchImpl = globalThis.fetch
} = {}) {
  if (!healthEndpoint || !fetchImpl) {
    return {
      status: 'local',
      proxyReachable: false,
      aiConfigured: false,
      searchConfigured: false
    };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(healthEndpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      credentials: 'same-origin',
      signal: controller.signal
    });
    if (!response.ok) throw new Error('AI_HEALTH_UNAVAILABLE');
    const payload = await response.json();
    return {
      status: payload.status || 'degraded',
      proxyReachable: true,
      aiConfigured: payload.services?.ai?.configured === true,
      searchConfigured: payload.services?.search?.configured === true,
      searchProvider: payload.services?.search?.provider || null,
      promptVersions: payload.promptVersions || null
    };
  } catch {
    return {
      status: 'unreachable',
      proxyReachable: false,
      aiConfigured: false,
      searchConfigured: false
    };
  } finally {
    clearTimeout(timeout);
  }
}
