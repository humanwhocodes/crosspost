/**
 * @fileoverview Tests for the Twitter authorization utility.
 */

/* global fetch */

//-----------------------------------------------------------------------------
// Imports
//-----------------------------------------------------------------------------

import assert from "node:assert";
import { createHash } from "node:crypto";
import http from "node:http";
import nock from "nock";
import { authorizeTwitter } from "../../src/util/twitter-auth.js";

//-----------------------------------------------------------------------------
// Helpers
//-----------------------------------------------------------------------------

const tokenResponse = {
	token_type: "bearer",
	expires_in: 7200,
	access_token: "access-token",
	scope: "tweet.read tweet.write users.read media.write offline.access",
	refresh_token: "refresh-token",
};

/**
 * Finds a local port that isn't in use.
 * @returns {Promise<number>} The port.
 */
async function getFreePort() {
	const server = http.createServer();

	await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address();
	await new Promise(resolve => server.close(resolve));

	return port;
}

/**
 * Starts an authorization and waits until it's ready to receive the callback.
 * @param {Object} options Options for authorizeTwitter().
 * @returns {Promise<{authorization: Promise<Object>, authorizationUrl: URL}>}
 *      The pending authorization and the URL to open in a browser.
 */
function startAuthorization(options) {
	return new Promise((resolve, reject) => {
		const authorization = authorizeTwitter({
			...options,
			onAuthorizationUrl: url =>
				resolve({ authorization, authorizationUrl: new URL(url) }),
		});

		authorization.catch(reject);
	});
}

//-----------------------------------------------------------------------------
// Tests
//-----------------------------------------------------------------------------

describe("authorizeTwitter()", () => {
	let redirectUri;

	before(() => {
		nock.disableNetConnect();
	});

	beforeEach(async () => {
		redirectUri = `http://127.0.0.1:${await getFreePort()}/callback`;
	});

	afterEach(() => {
		nock.cleanAll();
	});

	after(() => {
		nock.enableNetConnect();
	});

	it("should throw an error when the client ID is missing", async () => {
		await assert.rejects(
			authorizeTwitter({
				onAuthorizationUrl() {},
			}),
			{
				name: "TypeError",
				message: "Missing Twitter client ID.",
			},
		);
	});

	it("should throw an error when the redirect URI is invalid", async () => {
		await assert.rejects(
			authorizeTwitter({
				clientId: "client-id",
				redirectUri: "callback",
				onAuthorizationUrl() {},
			}),
			{
				name: "TypeError",
				message: "Invalid redirect URI: callback",
			},
		);
	});

	it("should throw an error when the redirect URI isn't local", async () => {
		await assert.rejects(
			authorizeTwitter({
				clientId: "client-id",
				redirectUri: "https://example.com/callback",
				onAuthorizationUrl() {},
			}),
			{
				name: "TypeError",
				message:
					"Unsupported redirect URI: https://example.com/callback (only http://127.0.0.1 with a port is supported).",
			},
		);
	});

	it("should return the tokens after the user authorizes the app", async () => {
		const { authorization, authorizationUrl } = await startAuthorization({
			clientId: "client-id",
			redirectUri,
		});
		const state = authorizationUrl.searchParams.get("state");
		const codeChallenge =
			authorizationUrl.searchParams.get("code_challenge");

		assert.strictEqual(
			authorizationUrl.searchParams.get("scope"),
			"tweet.read tweet.write users.read media.write offline.access",
		);

		nock("https://api.x.com")
			.post(
				"/2/oauth2/token",
				body =>
					body.code === "authorization-code" &&
					body.redirect_uri === redirectUri &&
					createHash("sha256")
						.update(body.code_verifier)
						.digest("base64url") === codeChallenge,
			)
			.reply(200, tokenResponse);

		// other requests, such as for the favicon, shouldn't end the authorization
		const faviconResponse = await fetch(
			new URL("/favicon.ico", redirectUri),
		);
		assert.strictEqual(faviconResponse.status, 404);

		// Bun's fetch() sends "//" as "/", so only check that it's rejected
		const invalidUrlResponse = await fetch(
			`${new URL(redirectUri).origin}//`,
		);
		assert.ok(!invalidUrlResponse.ok);

		const before = Date.now();
		const response = await fetch(
			`${redirectUri}?state=${state}&code=authorization-code`,
		);
		assert.strictEqual(
			await response.text(),
			"Authorization complete. You can close this window.",
		);

		const tokens = await authorization;

		assert.strictEqual(tokens.accessToken, "access-token");
		assert.strictEqual(tokens.refreshToken, "refresh-token");
		assert.ok(tokens.expiresAt >= before + 7200 * 1000);
		assert.ok(tokens.expiresAt <= Date.now() + 7200 * 1000);
	});

	it("should throw an error when the state doesn't match", async () => {
		const { authorization } = await startAuthorization({
			clientId: "client-id",
			redirectUri,
		});

		const response = await fetch(
			`${redirectUri}?state=wrong-state&code=authorization-code`,
		);
		assert.strictEqual(response.status, 400);

		await assert.rejects(authorization, {
			name: "Error",
			message: "Twitter authorization failed: invalid state.",
		});
	});

	it("should throw an error when the user denies access", async () => {
		const { authorization, authorizationUrl } = await startAuthorization({
			clientId: "client-id",
			redirectUri,
		});
		const state = authorizationUrl.searchParams.get("state");

		const response = await fetch(
			`${redirectUri}?state=${state}&error=access_denied`,
		);
		assert.strictEqual(response.status, 400);

		await assert.rejects(authorization, {
			name: "Error",
			message: "Twitter authorization failed: access_denied.",
		});
	});

	it("should throw an error when the authorization times out", async () => {
		await assert.rejects(
			authorizeTwitter({
				clientId: "client-id",
				redirectUri,
				timeout: 10,
				onAuthorizationUrl() {},
			}),
			{
				name: "Error",
				message: "Twitter authorization timed out after 10ms.",
			},
		);
	});

	it("should throw an error when Twitter rejects the authorization code", async () => {
		nock("https://api.x.com").post("/2/oauth2/token").reply(400, {
			error: "invalid_request",
			error_description:
				"Value passed for the authorization code was invalid.",
		});

		const { authorization, authorizationUrl } = await startAuthorization({
			clientId: "client-id",
			redirectUri,
		});
		const state = authorizationUrl.searchParams.get("state");

		await fetch(`${redirectUri}?state=${state}&code=authorization-code`);

		await assert.rejects(authorization, {
			name: "Error",
			message:
				"400: Failed to get Twitter access token: Value passed for the authorization code was invalid.",
		});
	});

	it("should throw an error when Twitter doesn't return a refresh token", async () => {
		nock("https://api.x.com")
			.post("/2/oauth2/token")
			.reply(200, { ...tokenResponse, refresh_token: undefined });

		const { authorization, authorizationUrl } = await startAuthorization({
			clientId: "client-id",
			redirectUri,
		});
		const state = authorizationUrl.searchParams.get("state");

		await fetch(`${redirectUri}?state=${state}&code=authorization-code`);

		await assert.rejects(authorization, {
			name: "Error",
			message: "Twitter didn't return a refresh token.",
		});
	});
});
