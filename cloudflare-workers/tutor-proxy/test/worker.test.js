import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';

const originalFetch = globalThis.fetch;
let upstream;
globalThis.fetch = (...args) => {
  if (!upstream) throw new Error('Unexpected outbound call: tests must remain offline');
  return upstream(...args);
};
after(() => { globalThis.fetch = originalFetch; });

const origin = 'https://austin-academics.pages.dev';
const env = { ANTHROPIC_API_KEY: 'offline-test-placeholder', DEFAULT_MODEL: 'claude-sonnet-5-6' };
const chatBody = {
  model: 'claude-opus-5-5',
  thinking: { type: 'between_tools' },
  max_tokens: 2000,
  system: [{ type: 'text', text: 'You are a tutor.', cache_control: { type: 'ephemeral', ttl: '1h' } }],
  messages: [{ role: 'user', content: 'Hello' }]
};

function request(path, body, headers = { Origin: origin, 'Content-Type': 'application/json' }) {
  return new Request('https://tutor-proxy.stvastn.workers.dev' + path, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
}

function mockAnthropic(assertBody, response = { content: [{ type: 'text', text: 'Tutor reply.' }] }) {
  upstream = async (url, options) => {
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['x-api-key'], env.ANTHROPIC_API_KEY);
    assert.equal(options.headers['anthropic-version'], '2023-06-01');
    const body = JSON.parse(options.body);
    if (assertBody) assertBody(body);
    return Response.json(response);
  };
}

test('preflight from an allowed origin returns 204 and CORS headers', async () => {
  const response = await worker.fetch(new Request('https://example.invalid/chat', {
    method: 'OPTIONS',
    headers: { Origin: origin }
  }), env);
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  assert.equal(response.headers.get('access-control-allow-methods'), 'POST, OPTIONS');
  assert.equal(response.headers.get('vary'), 'Origin');
});

test('preflight from a disallowed origin is rejected', async () => {
  const response = await worker.fetch(new Request('https://example.invalid/', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example' }
  }), env);
  assert.equal(response.status, 403);
});

test('GET remains rejected', async () => {
  const response = await worker.fetch(new Request('https://example.invalid/'), env);
  assert.equal(response.status, 405);
  assert.equal(await response.text(), 'Method not allowed');
});

test('unapproved origin remains rejected', async () => {
  assert.equal((await worker.fetch(request('/chat', chatBody, { Origin: 'https://example.invalid' }), env)).status, 403);
});

test('invalid JSON remains rejected', async () => {
  const response = await worker.fetch(request('/chat', '{'), env);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'Invalid JSON' });
});

test('missing chat messages remain rejected', async () => {
  const response = await worker.fetch(request('/', { model: 'claude-sonnet-5-5' }), env);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'Missing required fields' });
});

test('unexpected chat fields are rejected', async () => {
  const response = await worker.fetch(request('/chat', { ...chatBody, stream: true }), env);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'Unexpected fields' });
});

test('oversized bodies are rejected', async () => {
  const huge = 'x'.repeat(200 * 1024 + 10);
  const response = await worker.fetch(request('/chat', huge), env);
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: 'Request body too large' });
});

test('too many messages are rejected', async () => {
  const messages = Array.from({ length: 61 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'm' + i }));
  const response = await worker.fetch(request('/chat', { ...chatBody, messages }), env);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'Too many messages' });
});

test('/ and /chat pass through Anthropic JSON and ignore the client model', async () => {
  for (const path of ['/', '/chat']) {
    mockAnthropic((body) => {
      assert.equal(body.model, 'claude-sonnet-5-6');
      assert.equal(body.max_tokens, 2000);
      assert.deepEqual(body.messages, chatBody.messages);
      assert.deepEqual(body.system, chatBody.system);
      assert.equal(body.thinking, undefined);
      assert.deepEqual(body.output_config, { effort: 'low' });
      assert.equal(body.temperature, undefined);
    }, { id: 'msg_1', content: [{ type: 'thinking', thinking: 'plan' }, { type: 'text', text: 'Tutor reply.' }] });
    try {
      const response = await worker.fetch(request(path, { ...chatBody, temperature: 0.2, top_p: 0.9, top_k: 20 }), env);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('access-control-allow-origin'), origin);
      const data = await response.json();
      assert.equal(data.content[1].text, 'Tutor reply.');
    } finally { upstream = undefined; }
  }
});

test('max_tokens is capped at 4096', async () => {
  mockAnthropic((body) => {
    assert.equal(body.max_tokens, 4096);
  });
  try {
    const response = await worker.fetch(request('/chat', { ...chatBody, max_tokens: 8000 }), env);
    assert.equal(response.status, 200);
  } finally { upstream = undefined; }
});

test('between_tools is stripped for claude-sonnet-5-6 and effort defaults to low', async () => {
  mockAnthropic((body) => {
    assert.equal(body.model, 'claude-sonnet-5-6');
    assert.equal(body.thinking, undefined);
    assert.deepEqual(body.output_config, { effort: 'low' });
  });
  try {
    await worker.fetch(request('/chat', chatBody), env);
  } finally { upstream = undefined; }
});

test('disabled thinking is stripped for claude-sonnet-5-6', async () => {
  mockAnthropic((body) => {
    assert.equal(body.thinking, undefined);
    assert.equal(body.output_config, undefined);
  });
  try {
    await worker.fetch(request('/chat', { ...chatBody, thinking: { type: 'disabled' } }), env);
  } finally { upstream = undefined; }
});

test('client output_config.effort is preserved when between_tools is stripped', async () => {
  mockAnthropic((body) => {
    assert.equal(body.thinking, undefined);
    assert.deepEqual(body.output_config, { effort: 'medium' });
  });
  try {
    await worker.fetch(request('/chat', { ...chatBody, output_config: { effort: 'medium' } }), env);
  } finally { upstream = undefined; }
});

test('between_tools is passed through when DEFAULT_MODEL is claude-sonnet-5-5', async () => {
  mockAnthropic((body) => {
    assert.equal(body.model, 'claude-sonnet-5-5');
    assert.deepEqual(body.thinking, { type: 'between_tools' });
    assert.equal(body.output_config, undefined);
    assert.equal(body.temperature, undefined);
  });
  try {
    const response = await worker.fetch(request('/chat', { ...chatBody, temperature: 0.7 }), {
      ...env,
      DEFAULT_MODEL: 'claude-sonnet-5-5'
    });
    assert.equal(response.status, 200);
  } finally { upstream = undefined; }
});

test('cache_control ttl 1h is preserved on system blocks', async () => {
  mockAnthropic((body) => {
    assert.deepEqual(body.system[0].cache_control, { type: 'ephemeral', ttl: '1h' });
  });
  try {
    await worker.fetch(request('/chat', chatBody), env);
  } finally { upstream = undefined; }
});

test('clio dual system blocks are preserved', async () => {
  const system = [
    { type: 'text', text: 'Clio prompt', cache_control: { type: 'ephemeral', ttl: '1h' } },
    { type: 'text', text: 'SESSION STATE FROM WEBPAGE' }
  ];
  mockAnthropic((body) => {
    assert.deepEqual(body.system, system);
  });
  try {
    await worker.fetch(request('/chat', { ...chatBody, system }), env);
  } finally { upstream = undefined; }
});

test('dharma-bot assistant greeting is preserved as the first message', async () => {
  const messages = [
    { role: 'assistant', content: 'Hi! I heard you have been learning about Buddhism.' },
    { role: 'user', content: 'Mindfulness means paying attention.' }
  ];
  mockAnthropic((body) => {
    assert.deepEqual(body.messages, messages);
  });
  try {
    await worker.fetch(request('/chat', { ...chatBody, messages }), env);
  } finally { upstream = undefined; }
});

test('qianlong payload without thinking is forwarded', async () => {
  mockAnthropic((body) => {
    assert.equal(body.thinking, undefined);
    assert.equal(body.output_config, undefined);
    assert.equal(body.max_tokens, 900);
  });
  try {
    await worker.fetch(request('/', {
      model: 'claude-sonnet-5-5',
      max_tokens: 900,
      system: [{ type: 'text', text: 'Qianlong', cache_control: { type: 'ephemeral', ttl: '1h' } }],
      messages: [{ role: 'user', content: '[Begin diplomatic debrief]' }]
    }), env);
  } finally { upstream = undefined; }
});

test('rate limiter rejects when the binding reports failure', async () => {
  const limitedEnv = {
    ...env,
    RATE_LIMITER: {
      async limit({ key }) {
        assert.equal(key, '203.0.113.9');
        return { success: false };
      }
    }
  };
  const response = await worker.fetch(request('/chat', chatBody, {
    Origin: origin,
    'Content-Type': 'application/json',
    'CF-Connecting-IP': '203.0.113.9'
  }), limitedEnv);
  assert.equal(response.status, 429);
  assert.deepEqual(await response.json(), { error: 'Too many requests' });
});

test('missing rate limiter binding does not block the request', async () => {
  mockAnthropic();
  try {
    const response = await worker.fetch(request('/chat', chatBody), env);
    assert.equal(response.status, 200);
  } finally { upstream = undefined; }
});

test('chat upstream failure is sanitized', async () => {
  upstream = async () => new Response(JSON.stringify({ error: { message: 'secret upstream detail', api_key: 'sk-ant-secret' } }), { status: 500 });
  try {
    const response = await worker.fetch(request('/chat', chatBody), env);
    assert.equal(response.status, 502);
    const data = await response.json();
    assert.deepEqual(data, { error: 'The tutoring service is temporarily unavailable. Please try again.' });
    assert.equal(JSON.stringify(data).includes('sk-ant-secret'), false);
    assert.equal(JSON.stringify(data).includes('secret upstream detail'), false);
  } finally { upstream = undefined; }
});

test('chat network failure is sanitized', async () => {
  upstream = async () => { throw new Error('simulated connection failure with sk-ant-secret'); };
  try {
    const response = await worker.fetch(request('/chat', chatBody), env);
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: 'The tutoring service is temporarily unavailable. Please try again.' });
  } finally { upstream = undefined; }
});

const kleioSection = {
  paragraphText: 'PARAGRAPH 1:\nThe first paragraph.\n\nPARAGRAPH 2:\nThe second paragraph.',
  coreElement: 'The Civil War was not about slavery',
  sources: 'Source A; Source B',
  checkType: 'deep_section'
};
const kleioConclusion = {
  paragraphText: 'In conclusion, historical accuracy matters.',
  coreElement: 'Conclusion',
  sources: 'Thesis: The Lost Cause myth distorts the Civil War.',
  checkType: 'deep_conclusion'
};

test('kleio deep_section preserves the live rubric and returns feedback', async () => {
  mockAnthropic((body) => {
    assert.equal(body.model, 'claude-sonnet-5-6');
    assert.equal(body.max_tokens, 4096);
    assert.deepEqual(body.output_config, { effort: 'low' });
    assert.equal(body.thinking, undefined);
    assert.match(body.system, /Review these TWO body paragraphs/);
    assert.match(body.system, /Available sources for this core element:\nSource A; Source B/);
    assert.match(body.system, /\*\*Overall Strengths:\*\*/);
    assert.equal(body.messages[0].content, `Core Element Being Refuted: ${kleioSection.coreElement}\n\n${kleioSection.paragraphText}\n\nProvide detailed feedback on both paragraphs as a cohesive argument.`);
  }, {
    content: [
      { type: 'thinking', thinking: 'Internal reasoning.' },
      { type: 'text', text: 'Section feedback.' }
    ]
  });
  try {
    const response = await worker.fetch(request('/kleio', kleioSection), env);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true, feedback: 'Section feedback.' });
  } finally { upstream = undefined; }
});

test('kleio deep_conclusion preserves the live rubric and returns feedback', async () => {
  mockAnthropic((body) => {
    assert.match(body.system, /reviewing a conclusion paragraph/);
    assert.match(body.system, /\*\*Suggestion for Improvement:\*\*/);
    assert.equal(body.messages[0].content, `Student's Thesis: ${kleioConclusion.sources}\n\nStudent's Conclusion:\n${kleioConclusion.paragraphText}\n\nProvide feedback on the conclusion.`);
  }, { content: [{ type: 'text', text: 'Conclusion feedback.' }] });
  try {
    const response = await worker.fetch(request('/kleio', kleioConclusion), env);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true, feedback: 'Conclusion feedback.' });
  } finally { upstream = undefined; }
});

test('kleio missing fields keep the success/error contract', async () => {
  const response = await worker.fetch(request('/kleio', { paragraphText: 'x' }), env);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { success: false, error: 'Missing required fields' });
});

test('kleio invalid JSON keeps the success/error contract', async () => {
  const response = await worker.fetch(request('/kleio', '{'), env);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { success: false, error: 'Invalid JSON' });
});

test('kleio upstream failure is sanitized', async () => {
  upstream = async () => new Response('{"error":{"message":"raw anthropic boom","request_id":"req_123"}}', { status: 400 });
  try {
    const response = await worker.fetch(request('/kleio', kleioSection), env);
    assert.equal(response.status, 502);
    const data = await response.json();
    assert.deepEqual(data, { success: false, error: 'The tutoring service is temporarily unavailable. Please try again.' });
    assert.equal(JSON.stringify(data).includes('raw anthropic boom'), false);
  } finally { upstream = undefined; }
});

test('kleio uses between_tools when DEFAULT_MODEL is claude-sonnet-5-5', async () => {
  mockAnthropic((body) => {
    assert.equal(body.model, 'claude-sonnet-5-5');
    assert.deepEqual(body.thinking, { type: 'between_tools' });
    assert.equal(body.output_config, undefined);
  }, { content: [{ type: 'text', text: 'Feedback.' }] });
  try {
    const response = await worker.fetch(request('/kleio', kleioSection), { ...env, DEFAULT_MODEL: 'claude-sonnet-5-5' });
    assert.equal(response.status, 200);
  } finally { upstream = undefined; }
});

for (const allowedOrigin of [origin, 'https://austin-academics.com']) {
  test('preflight and POST allow ' + allowedOrigin, async () => {
    const preflight = await worker.fetch(new Request('https://example.invalid/kleio', {
      method: 'OPTIONS',
      headers: { Origin: allowedOrigin }
    }), env);
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), allowedOrigin);
    mockAnthropic(null, { content: [{ type: 'text', text: 'Feedback.' }] });
    try {
      const response = await worker.fetch(request('/kleio', kleioSection, { Origin: allowedOrigin }), env);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('access-control-allow-origin'), allowedOrigin);
      assert.equal(response.headers.get('vary'), 'Origin');
    } finally { upstream = undefined; }
  });
}

test('unknown paths return 404', async () => {
  const response = await worker.fetch(request('/other', chatBody), env);
  assert.equal(response.status, 404);
});
