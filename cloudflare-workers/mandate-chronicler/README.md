# Mandate on the Brink
Review branch only. The game remains a separate unpublished HTML file. No student answers or credentials belong in this repository.

The HTML sends a single rationale, zero-based turn, binary choice and observer status to POST /feedback from the course origin. The only successful response is a reviewed feedback string. A provider outage or malformed answer leaves the game in guided offline mode. The final reflection and grade are never sent. The client and Worker reject common identifiers but cannot recognize every kind of personal data. Check the institutional settings for provider retention and infrastructure logs before classroom use.

## Validation and activation

Use Node 22 or later. Run `node --test check.mjs` in this directory. Use the repository's Wrangler 4 workflow with this folder as root. Check the rate limit namespace is unused on the account. Confirm the model ID for the account or set MODEL before activation. The Worker rejects requests until the LIMIT binding and ANTHROPIC_API_KEY secret are available. Configure the key only as a Worker secret. Never paste a key into a chat, commit, or browser script.

Test /feedback with fictional classroom evidence on the course origin. Test privacy rejection, a timeout, an invalid origin and an invalid response. Verify a single approved question and a usable offline alternative. The game expects mandate-chronicler.stvastn.workers.dev. Verify that address before publishing the game after instructor review.
