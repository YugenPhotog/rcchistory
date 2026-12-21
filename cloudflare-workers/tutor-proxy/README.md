# tutor-proxy Cloudflare Worker

`tutor-proxy` is the shared Anthropic proxy for the austin-academics.com course
chatbots and the Lost Cause / Dunning essay builders. It replaces the Val Town
endpoints `phil120tutor.val.run` and
`kleio--f1f4d0c2e0e411f08d2f42dde27851f2.web.val.run`.

This Worker is independent of `herr-magister`. Do not change that pilot Worker
when editing this directory.

## Production target

- Expected URL: <https://tutor-proxy.stvastn.workers.dev/>
- Chat routes: `POST /` and `POST /chat`
- Essay feedback route: `POST /kleio`
- Secret name: `ANTHROPIC_API_KEY` (never committed)
- Default model var: `DEFAULT_MODEL=claude-sonnet-5-6`
- Allowed browser origins:
  - `https://austin-academics.pages.dev`
  - `https://austin-academics.com`

The Worker ignores any client-requested `model`, including Opus. Switching back
to `claude-sonnet-5-5` is a one-line `DEFAULT_MODEL` change.

## Behavior

### Chat pass-through

The browser still sends the existing Anthropic Messages payload: `system`
blocks (including `cache_control: { type: "ephemeral", ttl: "1h" }`),
`messages`, `max_tokens`, and, for most bots, `thinking: { type: "between_tools" }`.

The Worker then:

- Forces `env.DEFAULT_MODEL || "claude-sonnet-5-6"`
- Caps `max_tokens` at 4096
- Preserves client `system` and `messages`, including ClioBot dual system
  blocks and DharmaBot's assistant greeting
- On models other than `claude-sonnet-5-5`, strips `thinking.type` of
  `between_tools` or `disabled`. If the client asked for `between_tools` and
  did not set `output_config.effort`, the Worker sets `effort: "low"`
- On `claude-sonnet-5-5`, passes `thinking: { type: "between_tools" }` through
- Strips `temperature`, `top_p`, and `top_k` for Claude 5.x models
- Returns the Anthropic JSON unchanged on success

### `/kleio` essay feedback

This route ports the live Val Town Lost Cause / Dunning deep-check endpoint.
It keeps the original `deep_section` and `deep_conclusion` prompts and the
`{ success, feedback }` / `{ success, error }` JSON contract. Adaptive thinking
on Sonnet 5.6 uses `output_config: { effort: "low" }` and `max_tokens: 4096`.
The reply parser selects the first `type === "text"` content block.

### Abuse protection

- CORS allowlist with echoed `Origin` and `Vary: Origin`
- POST-only, JSON parse checks, top-level field allowlists
- 200 KB body cap and 60-message cap
- Rate limiting by `CF-Connecting-IP` (30 requests / 60 seconds)
- Upstream failures return a generic 502; raw Anthropic errors are not sent to
  the browser

## Local workflow

From this directory:

```sh
npm ci
npm run check
npm test
npm run dry-run
```

Tests mock Anthropic and stay offline. `npm run dry-run` validates the Worker
without deploying it.

After the Worker is deployed and smoke-tested, set the Cloudflare secret if it
is not already present:

```sh
npx wrangler secret put ANTHROPIC_API_KEY
```

Do not merge the frontend cutover until that live smoke test succeeds.

## Repository files

- `src/worker.js`: Worker source
- `test/worker.test.js`: offline CORS, routing, model, kleio, and abuse tests
- `wrangler.jsonc`: runtime configuration, `DEFAULT_MODEL`, and rate limit
- `package.json` and `package-lock.json`: pinned Wrangler tooling
