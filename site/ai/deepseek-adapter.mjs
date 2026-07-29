export class AIProxyError extends Error {
  constructor(code, status = 0) {
    super(code);
    this.name = code === 'AI_PROXY_TIMEOUT' ? 'AbortError' : 'AIProxyError';
    this.code = code;
    this.status = status;
  }
}

async function postToProxy({
  endpoint,
  operation,
  payload,
  timeoutMs,
  fetchImpl
}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ operation, ...payload }),
      signal: controller.signal,
      credentials: 'same-origin',
      cache: 'no-store'
    });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new AIProxyError('AI_PROXY_TIMEOUT');
    }
    throw new AIProxyError('AI_PROXY_UNAVAILABLE');
  } finally {
    clearTimeout(timeout);
  }

  let body;
  try {
    body = await response.json();
  } catch {
    throw new AIProxyError('AI_PROXY_INVALID_RESPONSE', response.status);
  }

  if (!response.ok || !body?.data) {
    throw new AIProxyError(
      body?.error?.code || 'AI_PROXY_REQUEST_FAILED',
      response.status
    );
  }
  return body.data;
}

function summarizeDevices(devices = {}) {
  return Object.fromEntries(
    ['window', 'range_hood', 'air_purifier'].map(deviceId => [
      deviceId,
      {
        on: Boolean(devices[deviceId]?.on),
        controlMode: devices[deviceId]?.controlMode || 'ai',
        constraints: devices[deviceId]?.constraints || []
      }
    ])
  );
}

export function createDeepSeekAdapters({
  endpoint,
  timeoutMs = 4_000,
  searchTimeoutMs = 8_500,
  fetchImpl = globalThis.fetch
}) {
  if (!endpoint) throw new Error('AI proxy endpoint is required');
  if (!fetchImpl) throw new Error('fetch is required');

  return {
    intent: Object.freeze({
      name: 'deepseek-intent-v1',
      async parse(request, _now, context = {}) {
        return postToProxy({
          endpoint,
          operation: 'parse_intent',
          payload: {
            request,
            context: {
              deviceSummary: summarizeDevices(context.currentState?.devices)
            }
          },
          timeoutMs,
          fetchImpl
        });
      }
    }),
    reply: Object.freeze({
      name: 'deepseek-reply-v1',
      async render({ request, intent, receipt, state, airQuality, replyContext }) {
        return postToProxy({
          endpoint,
          operation: 'render_reply',
          payload: {
            request,
            intent,
            receipt,
            airQuality,
            deviceSummary: summarizeDevices(state?.devices),
            searchResults: [],
            replyContext: replyContext || {}
          },
          timeoutMs: intent.route === 'realtime_search'
            ? searchTimeoutMs
            : timeoutMs,
          fetchImpl
        });
      }
    })
  };
}
