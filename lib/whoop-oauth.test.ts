import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { WHOOP_PUBLIC_REDIRECT_URI, whoopRedirectUri } from "./whoop-oauth";

const previousOverride = process.env.WHOOP_REDIRECT_URI;

afterEach(() => {
  if (previousOverride === undefined) delete process.env.WHOOP_REDIRECT_URI;
  else process.env.WHOOP_REDIRECT_URI = previousOverride;
});

test("whoopRedirectUri uses the public callback behind a non-local host", () => {
  delete process.env.WHOOP_REDIRECT_URI;
  const request = new Request("http://internal-gate.example/api/whoop/connect", {
    headers: { "x-forwarded-host": "internal-gate.example", "x-forwarded-proto": "https" },
  });
  assert.equal(whoopRedirectUri(request), WHOOP_PUBLIC_REDIRECT_URI);
});

test("whoopRedirectUri uses the request origin on localhost", () => {
  delete process.env.WHOOP_REDIRECT_URI;
  const request = new Request("http://localhost:3000/api/whoop/connect");
  assert.equal(whoopRedirectUri(request), "http://localhost:3000/api/whoop/callback");
});

test("whoopRedirectUri honors WHOOP_REDIRECT_URI", () => {
  process.env.WHOOP_REDIRECT_URI = "https://custom.example/callback";
  const request = new Request("https://training-log.apps.grok.bot/api/whoop/connect");
  assert.equal(whoopRedirectUri(request), "https://custom.example/callback");
});