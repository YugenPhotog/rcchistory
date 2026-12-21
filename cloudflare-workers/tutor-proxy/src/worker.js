/**
 * Cloudflare Worker — shared course tutor proxy
 *
 * Routes:
 *   POST / and POST /chat  — Anthropic Messages API pass-through for course chatbots
 *   POST /kleio            — Lost Cause / Dunning essay deep-check feedback
 *
 * Secret: ANTHROPIC_API_KEY
 * Var:    DEFAULT_MODEL (claude-sonnet-5-6)
 */

const ALLOWED_ORIGINS = ['https://austin-academics.pages.dev', 'https://austin-academics.com'];
const FALLBACK_MODEL = 'claude-sonnet-5-6';
const SONNET_55 = 'claude-sonnet-5-5';
const MAX_BODY_BYTES = 200 * 1024;
const MAX_MESSAGES = 60;
const MAX_TOKENS_CAP = 4096;
const KLEIO_MAX_TOKENS = 4096;
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';
const GENERIC_UPSTREAM_ERROR = 'The tutoring service is temporarily unavailable. Please try again.';
const CHAT_FIELDS = new Set([
  'model',
  'messages',
  'system',
  'max_tokens',
  'thinking',
  'output_config',
  'temperature',
  'top_p',
  'top_k'
]);
const KLEIO_FIELDS = new Set(['paragraphText', 'coreElement', 'sources', 'checkType']);
const SAMPLING_FIELDS = ['temperature', 'top_p', 'top_k'];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = normalizePath(url.pathname);

    if (request.method === 'OPTIONS') {
      const origin = request.headers.get('Origin') || '';
      if (origin && !ALLOWED_ORIGINS.includes(origin)) {
        return new Response('Forbidden', { status: 403 });
      }
      return new Response(null, {
        status: 204,
        headers: corsHeaders(request)
      });
    }

    if (request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405 });
    }

    const origin = request.headers.get('Origin') || '';
    if (!ALLOWED_ORIGINS.includes(origin)) {
      return new Response('Forbidden', { status: 403 });
    }

    const limited = await enforceRateLimit(request, env);
    if (limited) return limited;

    if (path === '/' || path === '/chat') {
      return handleChat(request, env);
    }
    if (path === '/kleio') {
      return handleKleio(request, env);
    }
    return jsonError('Not found', 404, request);
  }
};

function normalizePath(pathname) {
  if (!pathname || pathname === '/') return '/';
  return pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

function defaultModel(env) {
  return (env && env.DEFAULT_MODEL) || FALLBACK_MODEL;
}

async function enforceRateLimit(request, env) {
  const limiter = env && env.RATE_LIMITER;
  if (!limiter || typeof limiter.limit !== 'function') return null;
  const key = request.headers.get('CF-Connecting-IP') || 'unknown';
  try {
    const { success } = await limiter.limit({ key });
    if (!success) {
      return jsonError('Too many requests', 429, request);
    }
  } catch (err) {
    console.error(JSON.stringify({ message: 'rate limiter failed', error: err instanceof Error ? err.message : String(err) }));
  }
  return null;
}

async function readJsonBody(request) {
  const declared = Number(request.headers.get('Content-Length') || '0');
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return { error: 'Request body too large', status: 413 };
  }
  let raw;
  try {
    raw = await request.text();
  } catch {
    return { error: 'Invalid JSON', status: 400 };
  }
  if (raw.length > MAX_BODY_BYTES) {
    return { error: 'Request body too large', status: 413 };
  }
  try {
    const body = JSON.parse(raw);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { error: 'Invalid JSON', status: 400 };
    }
    return { body };
  } catch {
    return { error: 'Invalid JSON', status: 400 };
  }
}

function unexpectedFields(body, allowed) {
  return Object.keys(body).filter((key) => !allowed.has(key));
}

async function handleChat(request, env) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonError(parsed.error, parsed.status, request);

  const body = parsed.body;
  if (unexpectedFields(body, CHAT_FIELDS).length) {
    return jsonError('Unexpected fields', 400, request);
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return jsonError('Missing required fields', 400, request);
  }
  if (body.messages.length > MAX_MESSAGES) {
    return jsonError('Too many messages', 400, request);
  }

  const model = defaultModel(env);
  const outbound = buildChatPayload(body, model);
  return forwardAnthropic(outbound, env, request, { passthrough: true });
}

function buildChatPayload(body, model) {
  const outbound = {
    model,
    messages: body.messages
  };

  if (body.system !== undefined) outbound.system = body.system;

  let maxTokens = body.max_tokens;
  if (typeof maxTokens !== 'number' || !Number.isFinite(maxTokens) || maxTokens <= 0) {
    maxTokens = MAX_TOKENS_CAP;
  }
  outbound.max_tokens = Math.min(Math.floor(maxTokens), MAX_TOKENS_CAP);

  if (body.output_config && typeof body.output_config === 'object' && !Array.isArray(body.output_config)) {
    outbound.output_config = { ...body.output_config };
  }

  const thinking = body.thinking;
  const thinkingType = thinking && typeof thinking === 'object' ? thinking.type : undefined;
  const incompatibleThinking = thinkingType === 'between_tools' || thinkingType === 'disabled';

  if (model === SONNET_55) {
    if (thinking !== undefined) outbound.thinking = thinking;
  } else if (thinking !== undefined && !incompatibleThinking) {
    outbound.thinking = thinking;
  }

  if (model !== SONNET_55 && thinkingType === 'between_tools') {
    const effort = outbound.output_config && outbound.output_config.effort;
    if (!effort) {
      outbound.output_config = { ...(outbound.output_config || {}), effort: 'low' };
    }
  }

  if (!isClaude5(model)) {
    for (const field of SAMPLING_FIELDS) {
      if (body[field] !== undefined) outbound[field] = body[field];
    }
  }

  return outbound;
}

function isClaude5(model) {
  return typeof model === 'string' && model.startsWith('claude-') && model.includes('-5-');
}

async function handleKleio(request, env) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return kleioError(parsed.error, parsed.status, request);

  const body = parsed.body;
  if (unexpectedFields(body, KLEIO_FIELDS).length) {
    return kleioError('Unexpected fields', 400, request);
  }

  const { paragraphText, coreElement, sources, checkType } = body;
  if (!paragraphText || !coreElement || !checkType) {
    return kleioError('Missing required fields', 400, request);
  }
  if (checkType !== 'deep_section' && checkType !== 'deep_conclusion') {
    return kleioError('Unsupported checkType', 400, request);
  }

  const { systemPrompt, userPrompt } = buildKleioPrompts(checkType, paragraphText, coreElement, sources);
  const model = defaultModel(env);
  const outbound = {
    model,
    max_tokens: KLEIO_MAX_TOKENS,
    system: systemPrompt,
    messages: [{ role: 'user', content: userPrompt }]
  };
  if (model !== SONNET_55) {
    outbound.output_config = { effort: 'low' };
  } else {
    outbound.thinking = { type: 'between_tools' };
  }

  let anthropicResp;
  try {
    anthropicResp = await callAnthropic(outbound, env);
  } catch (err) {
    console.error(JSON.stringify({ message: 'kleio upstream request failed', error: err instanceof Error ? err.message : String(err) }));
    return kleioError(GENERIC_UPSTREAM_ERROR, 502, request);
  }

  if (!anthropicResp.ok) {
    console.error(JSON.stringify({ message: 'kleio upstream error', status: anthropicResp.status }));
    return kleioError(GENERIC_UPSTREAM_ERROR, 502, request);
  }

  let data;
  try {
    data = await anthropicResp.json();
  } catch {
    return kleioError(GENERIC_UPSTREAM_ERROR, 502, request);
  }

  const feedback = (data.content || []).find((block) => block && block.type === 'text')?.text;
  if (typeof feedback !== 'string' || !feedback.trim()) {
    return kleioError(GENERIC_UPSTREAM_ERROR, 502, request);
  }

  return new Response(JSON.stringify({ success: true, feedback }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders(request)
    }
  });
}

function buildKleioPrompts(checkType, paragraphText, coreElement, sources) {
  if (checkType === 'deep_section') {
    return {
      systemPrompt:
        `You are a college history professor with expertise in Civil War memory and the Lost Cause myth. Review these TWO body paragraphs that together address one core element of the Lost Cause myth.

Provide substantive feedback on:
1. **Argument coherence**: Do the two paragraphs work together as a unified argument?
2. **Historical accuracy**: Do they interpret their sources correctly?
3. **Evidence strength**: Does their evidence actually refute the Lost Cause claim?
4. **Source engagement**: Do they demonstrate they READ and UNDERSTOOD their specific sources?
5. **Transitions**: How well does paragraph 1 connect to paragraph 2?
6. **AI detection**: Does this sound generic/AI-generated, or does it show genuine engagement with specific sources?

Available sources for this core element:
${sources || "No sources listed"}

Be constructive but rigorous. Point out specific improvements. If something seems AI-generated (generic phrasing, lack of specificity, suspiciously polished), note it diplomatically: "This feels generic - engage more directly with your specific source's language."

Format response as:
**Overall Strengths:** (2-3 sentences)
**Areas for Improvement:**
- [Specific issue with paragraph 1]
- [Specific issue with paragraph 2]
- [Issues with how they work together]
**Specific Revision Suggestion:** (one concrete tip for strengthening the argument)`,
      userPrompt: `Core Element Being Refuted: ${coreElement}

${paragraphText}

Provide detailed feedback on both paragraphs as a cohesive argument.`
    };
  }

  return {
    systemPrompt:
      `You are a college history professor reviewing a conclusion paragraph for an essay refuting the Lost Cause myth.

Evaluate:
1. **Synthesis**: Does it effectively summarize the three arguments without simply repeating?
2. **Significance**: Does it explain WHY historical accuracy about the Lost Cause matters?
3. **Connection to thesis**: Does it echo the thesis without copying it verbatim?
4. **Broader implications**: Does it connect to contemporary issues or historical memory?
5. **AI detection**: Does this sound generic or genuinely thoughtful?

Be encouraging but honest. Point out if it's too formulaic or if it adds meaningful insight.

Format response as:
**Strengths:**
**Needs Work:**
**Suggestion for Improvement:**`,
    userPrompt: `Student's Thesis: ${sources || "No thesis provided"}

Student's Conclusion:
${paragraphText}

Provide feedback on the conclusion.`
  };
}

async function forwardAnthropic(outbound, env, request, { passthrough }) {
  let anthropicResp;
  try {
    anthropicResp = await callAnthropic(outbound, env);
  } catch (err) {
    console.error(JSON.stringify({ message: 'chat upstream request failed', error: err instanceof Error ? err.message : String(err) }));
    return jsonError(GENERIC_UPSTREAM_ERROR, 502, request);
  }

  if (!anthropicResp.ok) {
    console.error(JSON.stringify({ message: 'chat upstream error', status: anthropicResp.status }));
    return jsonError(GENERIC_UPSTREAM_ERROR, 502, request);
  }

  if (passthrough) {
    const text = await anthropicResp.text();
    return new Response(text, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        ...corsHeaders(request)
      }
    });
  }

  return jsonError(GENERIC_UPSTREAM_ERROR, 502, request);
}

async function callAnthropic(payload, env) {
  if (!env || !env.ANTHROPIC_API_KEY) {
    throw new Error('missing api key');
  }
  return fetch(ANTHROPIC_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': ANTHROPIC_VERSION
    },
    body: JSON.stringify(payload)
  });
}

function corsHeaders(request) {
  const origin = request.headers.get('Origin');
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Vary': 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  };
}

function jsonError(msg, status, request) {
  return new Response(JSON.stringify({ error: msg }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders(request)
    }
  });
}

function kleioError(msg, status, request) {
  return new Response(JSON.stringify({ success: false, error: msg }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders(request)
    }
  });
}
