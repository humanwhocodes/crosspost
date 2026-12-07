/**
 * @fileoverview Utility for authorizing a Twitter account with OAuth 2.0.
 */

/* global setTimeout, clearTimeout */

//-----------------------------------------------------------------------------
// Imports
//-----------------------------------------------------------------------------

import http from "node:http";
import { ApiRequestError, ApiResponseError, TwitterApi } from "twitter-api-v2";

//-----------------------------------------------------------------------------
// Type Definitions
//-----------------------------------------------------------------------------

/**
 * @typedef {import("../strategies/twitter.js").TwitterOAuth2Tokens} TwitterOAuth2Tokens
 * @typedef {import("../strategies/twitter.js").TwitterOAuth2ErrorResponse} TwitterOAuth2ErrorResponse
 *
 * @typedef {Object} AuthorizeTwitterOptions
 * @property {string} clientId The OAuth 2.0 client ID for the Twitter app.
 * @property {string} [clientSecret] The OAuth 2.0 client secret for the Twitter app (confidential clients only).
 * @property {string} [redirectUri] The callback URL registered for the Twitter app.
 * @property {number} [timeout] The maximum time to wait for the authorization in milliseconds.
 * @property {(url: string) => void} onAuthorizationUrl Receives the URL to open in a browser.
 */

//-----------------------------------------------------------------------------
// Constants
//-----------------------------------------------------------------------------

export const DEFAULT_REDIRECT_URI = "http://127.0.0.1:8787/callback";
export const DEFAULT_TIMEOUT = 5 * 60 * 1000;

/**
 * The minimum scopes needed to post tweets with images and to refresh tokens.
 * @type {import("twitter-api-v2").TOAuth2Scope[]}
 */
const SCOPES = [
	"tweet.read",
	"tweet.write",
	"users.read",
	"media.write",
	"offline.access",
];

//-----------------------------------------------------------------------------
// Helpers
//-----------------------------------------------------------------------------

/**
 * Starts a local server and waits for Twitter to redirect the browser to it.
 * @param {URL} redirectUrl The callback URL to listen on.
 * @param {string} state The state that the callback must include.
 * @param {number} timeout The maximum time to wait in milliseconds.
 * @param {() => void} onListening Called when the server is ready.
 * @returns {Promise<string>} The authorization code.
 */
function waitForAuthorizationCode(redirectUrl, state, timeout, onListening) {
	return new Promise((resolve, reject) => {
		const server = http.createServer((request, response) => {
			/** @type {URL} */
			let url;

			// ignore requests with an invalid URL, such as "//"
			try {
				url = new URL(request.url ?? "/", redirectUrl);
			} catch {
				response.writeHead(400).end();
				return;
			}

			// ignore other requests, such as for favicon.ico
			if (url.pathname !== redirectUrl.pathname) {
				response.writeHead(404).end();
				return;
			}

			const code = url.searchParams.get("code");

			if (url.searchParams.get("state") !== state) {
				response.writeHead(400).end("Authorization failed.");
				finish(
					new Error("Twitter authorization failed: invalid state."),
				);
			} else if (!code) {
				const error = url.searchParams.get("error") ?? "missing code";

				response.writeHead(400).end("Authorization failed.");
				finish(new Error(`Twitter authorization failed: ${error}.`));
			} else {
				response.end(
					"Authorization complete. You can close this window.",
				);
				finish(undefined, code);
			}
		});

		const timer = setTimeout(() => {
			finish(
				new Error(
					`Twitter authorization timed out after ${timeout}ms.`,
				),
			);
		}, timeout);

		/**
		 * @param {Error} [error] The error to reject with.
		 * @param {string} [code] The authorization code to resolve with.
		 */
		const finish = (error, code) => {
			clearTimeout(timer);
			server.close();

			if (error) {
				reject(error);
			} else {
				resolve(/** @type {string} */ (code));
			}
		};

		server.on("error", finish);
		server.listen(
			Number(redirectUrl.port),
			redirectUrl.hostname,
			onListening,
		);
	});
}

//-----------------------------------------------------------------------------
// Exports
//-----------------------------------------------------------------------------

/**
 * Authorizes a Twitter account with the OAuth 2.0 Authorization Code Flow
 * with PKCE. A local server receives the authorization code from Twitter.
 * @param {AuthorizeTwitterOptions} options Options for the authorization.
 * @returns {Promise<TwitterOAuth2Tokens>} The tokens for the account.
 * @throws {TypeError} If the options are invalid.
 * @throws {Error} If the authorization fails.
 */
export async function authorizeTwitter({
	clientId,
	clientSecret,
	redirectUri = DEFAULT_REDIRECT_URI,
	timeout = DEFAULT_TIMEOUT,
	onAuthorizationUrl,
}) {
	if (!clientId) {
		throw new TypeError("Missing Twitter client ID.");
	}

	if (typeof onAuthorizationUrl !== "function") {
		throw new TypeError("Missing authorization URL callback.");
	}

	/** @type {URL} */
	let redirectUrl;

	try {
		redirectUrl = new URL(redirectUri);
	} catch {
		throw new TypeError(`Invalid redirect URI: ${redirectUri}`);
	}

	if (
		redirectUrl.protocol !== "http:" ||
		redirectUrl.hostname !== "127.0.0.1" ||
		!redirectUrl.port
	) {
		throw new TypeError(
			`Unsupported redirect URI: ${redirectUri} (only http://127.0.0.1 with a port is supported).`,
		);
	}

	const client = new TwitterApi({ clientId, clientSecret });
	const { url, state, codeVerifier } = client.generateOAuth2AuthLink(
		redirectUri,
		{ scope: SCOPES },
	);
	const code = await waitForAuthorizationCode(
		redirectUrl,
		state,
		timeout,
		() => onAuthorizationUrl(url),
	);
	const requestTime = Date.now();
	let result;

	try {
		result = await client.loginWithOAuth2({
			code,
			codeVerifier,
			redirectUri,
		});
	} catch (error) {
		if (error instanceof ApiResponseError) {
			const errorResponse =
				/** @type {TwitterOAuth2ErrorResponse|undefined} */ (
					error.data
				);
			const details =
				errorResponse?.error_description ?? errorResponse?.error;

			throw new Error(
				`${error.code}: Failed to get Twitter access token${details ? `: ${details}` : "."}`,
			);
		}

		if (error instanceof ApiRequestError) {
			throw new Error(
				`Failed to get Twitter access token: ${error.requestError?.message ?? error.message}`,
			);
		}

		throw error;
	}

	if (!result.refreshToken) {
		throw new Error("Twitter didn't return a refresh token.");
	}

	return {
		accessToken: result.accessToken,
		refreshToken: result.refreshToken,
		expiresAt: requestTime + result.expiresIn * 1000,
	};
}
