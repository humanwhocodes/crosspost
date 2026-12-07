/**
 * @fileoverview Twitter strategy for posting tweets.
 * @author Nicholas C. Zakas
 */
/* global Buffer */

//-----------------------------------------------------------------------------
// Imports
//-----------------------------------------------------------------------------

import { ApiRequestError, ApiResponseError, TwitterApi } from "twitter-api-v2";
import { validatePostOptions } from "../util/options.js";
import { getImageMimeType } from "../util/images.js";

//-----------------------------------------------------------------------------
// Type Definitions
//-----------------------------------------------------------------------------

/**
 * @typedef {Object} TwitterOAuth1Options
 * @property {string} accessTokenKey The access token for the Twitter app.
 * @property {string} accessTokenSecret The access token secret for the Twitter app.
 * @property {string} apiConsumerKey The app (consumer) key for the Twitter app.
 * @property {string} apiConsumerSecret The app (consumer) secret for the Twitter app.
 * @property {never} [accessToken] Not used with OAuth 1.0a.
 * @property {never} [expiresAt] Not used with OAuth 1.0a.
 * @property {never} [clientId] Not used with OAuth 1.0a.
 * @property {never} [clientSecret] Not used with OAuth 1.0a.
 * @property {never} [refreshToken] Not used with OAuth 1.0a.
 * @property {never} [onTokenRefresh] Not used with OAuth 1.0a.
 *
 * @typedef {Object} TwitterOAuth2Tokens
 * @property {string} accessToken The OAuth 2.0 user access token.
 * @property {string} refreshToken The OAuth 2.0 refresh token.
 * @property {number} expiresAt When the access token expires, in milliseconds since the Unix epoch.
 *
 * @typedef {Object} TwitterOAuth2AccessOptions
 * @property {string} accessToken The OAuth 2.0 user access token.
 * @property {number} [expiresAt] When the access token expires, in milliseconds since the Unix epoch.
 * @property {never} [clientId] Only used with a refresh token.
 * @property {never} [clientSecret] Only used with a refresh token.
 * @property {never} [refreshToken] Requires a client ID and a token refresh callback.
 * @property {never} [onTokenRefresh] Only used with a refresh token.
 * @property {never} [accessTokenKey] Not used with OAuth 2.0.
 * @property {never} [accessTokenSecret] Not used with OAuth 2.0.
 * @property {never} [apiConsumerKey] Not used with OAuth 2.0.
 * @property {never} [apiConsumerSecret] Not used with OAuth 2.0.
 *
 * @typedef {Object} TwitterOAuth2RefreshOptions
 * @property {string} clientId The OAuth 2.0 client ID for the Twitter app.
 * @property {string} [clientSecret] The OAuth 2.0 client secret for the Twitter app (confidential clients only).
 * @property {string} refreshToken The OAuth 2.0 refresh token.
 * @property {(tokens: TwitterOAuth2Tokens) => void|Promise<void>} onTokenRefresh Saves the new tokens after a refresh. Posting waits until it finishes.
 * @property {string} [accessToken] The current OAuth 2.0 user access token.
 * @property {number} [expiresAt] When the access token expires, in milliseconds since the Unix epoch.
 * @property {never} [accessTokenKey] Not used with OAuth 2.0.
 * @property {never} [accessTokenSecret] Not used with OAuth 2.0.
 * @property {never} [apiConsumerKey] Not used with OAuth 2.0.
 * @property {never} [apiConsumerSecret] Not used with OAuth 2.0.
 *
 * @typedef {TwitterOAuth1Options|TwitterOAuth2AccessOptions|TwitterOAuth2RefreshOptions} TwitterOptions
 *
 * @typedef {Object} TwitterOAuth2ErrorResponse
 * @property {string} [error] The OAuth 2.0 error code.
 * @property {string} [error_description] The description of the error.
 *
 * @typedef {Object} TwitterPostResponse
 * @property {Object} data The data of the posted tweet.
 * @property {string} data.id The ID of the tweet.
 * @property {string} data.text The text content of the tweet.
 * @property {string[]} data.edit_history_tweet_ids The edit history tweet IDs.
 */

/** @typedef {[string]|[string,string]|[string,string,string]|[string,string,string,string]} TwitterMediaIdArray */

/** @typedef {import("../types.js").PostOptions} PostOptions */

//-----------------------------------------------------------------------------
// Constants
//-----------------------------------------------------------------------------

// treat access tokens as expired a little early so they don't expire mid-request
const TOKEN_EXPIRATION_MARGIN = 30_000;

//-----------------------------------------------------------------------------
// Helpers
//-----------------------------------------------------------------------------

/**
 * Checks if an access token has expired or is about to expire.
 * @param {number|undefined} expiresAt When the access token expires, in milliseconds since the Unix epoch.
 * @returns {boolean} True if the access token has expired or is about to expire.
 */
function isExpiring(expiresAt) {
	return (
		expiresAt !== undefined &&
		expiresAt <= Date.now() + TOKEN_EXPIRATION_MARGIN
	);
}

//-----------------------------------------------------------------------------
// Exports
//-----------------------------------------------------------------------------

/**
 * A strategy for posting to Twitter.
 */
export class TwitterStrategy {
	/**
	 * The ID of the strategy.
	 * @type {string}
	 * @readonly
	 */
	id = "twitter";

	/**
	 * The display name of the strategy.
	 * @type {string}
	 * @readonly
	 */
	name = "X (formerly Twitter)";

	/**
	 * Options for this instance.
	 * @type {TwitterOptions}
	 */
	#options;

	/**
	 * The client for the Twitter API.
	 * @type {TwitterApi|undefined}
	 */
	#client;

	/**
	 * The OAuth 2.0 tokens from the most recent refresh.
	 * @type {TwitterOAuth2Tokens|undefined}
	 */
	#tokens;

	/**
	 * Refreshed OAuth 2.0 tokens that couldn't be saved yet.
	 * @type {TwitterOAuth2Tokens|undefined}
	 */
	#unsavedTokens;

	/**
	 * The OAuth 2.0 token refresh that is in progress.
	 * @type {Promise<TwitterOAuth2Tokens>|undefined}
	 */
	#refreshPromise;

	/**
	 * Creates a new instance.
	 * @param {TwitterOptions} options Options for the instance.
	 * @throws {Error} When options are missing.
	 */
	constructor(options) {
		const {
			accessTokenKey,
			accessTokenSecret,
			apiConsumerKey,
			apiConsumerSecret,
			accessToken,
			expiresAt,
			clientId,
			clientSecret,
			refreshToken,
			onTokenRefresh,
		} = options;
		const usesRefreshToken = Boolean(
			clientId || clientSecret || refreshToken || onTokenRefresh,
		);

		if (accessToken || usesRefreshToken) {
			if (
				accessTokenKey ||
				accessTokenSecret ||
				apiConsumerKey ||
				apiConsumerSecret
			) {
				throw new TypeError(
					"Cannot combine Twitter OAuth 1.0a and OAuth 2.0 options.",
				);
			}

			if (usesRefreshToken) {
				if (!clientId) {
					throw new TypeError("Missing Twitter client ID.");
				}

				if (!refreshToken) {
					throw new TypeError("Missing Twitter refresh token.");
				}

				if (typeof onTokenRefresh !== "function") {
					throw new TypeError(
						"Missing Twitter token refresh callback.",
					);
				}
			}

			if (expiresAt !== undefined && !Number.isFinite(expiresAt)) {
				throw new TypeError("Twitter expiresAt must be a number.");
			}

			if (accessToken) {
				this.#client = new TwitterApi(accessToken);
			}
		} else {
			if (!accessTokenKey) {
				throw new TypeError("Missing Twitter access token key.");
			}

			if (!accessTokenSecret) {
				throw new TypeError("Missing Twitter access token secret.");
			}

			if (!apiConsumerKey) {
				throw new TypeError("Missing Twitter consumer key.");
			}

			if (!apiConsumerSecret) {
				throw new TypeError("Missing Twitter consumer secret.");
			}

			this.#client = new TwitterApi({
				appKey: apiConsumerKey,
				appSecret: apiConsumerSecret,
				accessToken: accessTokenKey,
				accessSecret: accessTokenSecret,
			});
		}

		this.#options = options;
	}

	/**
	 * Refreshes the OAuth 2.0 access token and passes the new tokens to the
	 * onTokenRefresh callback. Concurrent calls share the same refresh.
	 * @returns {Promise<TwitterOAuth2Tokens>} The new tokens, after they were saved.
	 * @throws {Error} When the instance doesn't have a refresh token.
	 */
	async refreshAccessToken() {
		if (!this.#options.refreshToken) {
			throw new Error("Twitter token refresh requires a refresh token.");
		}

		if (!this.#refreshPromise) {
			this.#refreshPromise = this.#refreshTokens().finally(() => {
				this.#refreshPromise = undefined;
			});
		}

		return { ...(await this.#refreshPromise) };
	}

	/**
	 * Gets new OAuth 2.0 tokens and saves them. Twitter replaces the refresh
	 * token on every refresh, so tokens that couldn't be saved are kept and
	 * saved on the next call instead of requesting new ones.
	 * @returns {Promise<TwitterOAuth2Tokens>} The new tokens.
	 * @throws {Error} When the refresh or the onTokenRefresh callback fails.
	 */
	async #refreshTokens() {
		const { clientId, clientSecret, refreshToken, onTokenRefresh } =
			/** @type {TwitterOAuth2RefreshOptions} */ (this.#options);

		if (!this.#unsavedTokens) {
			const client = new TwitterApi({ clientId, clientSecret });
			const requestTime = Date.now();
			let result;

			try {
				result = await client.refreshOAuth2Token(
					this.#tokens?.refreshToken ?? refreshToken,
				);
			} catch (error) {
				if (error instanceof ApiResponseError) {
					const errorResponse =
						/** @type {TwitterOAuth2ErrorResponse|undefined} */ (
							error.data
						);
					const details =
						errorResponse?.error_description ??
						errorResponse?.error;

					throw new Error(
						`${error.code}: Failed to refresh Twitter access token${details ? `: ${details}` : "."}\nAuthorize again if the refresh token has expired or been revoked.`,
					);
				}

				if (error instanceof ApiRequestError) {
					throw new Error(
						`Failed to refresh Twitter access token: ${error.requestError?.message ?? error.message}`,
					);
				}

				throw error;
			}

			if (!result.refreshToken) {
				throw new Error("Twitter didn't return a new refresh token.");
			}

			this.#unsavedTokens = {
				accessToken: result.accessToken,
				refreshToken: result.refreshToken,
				expiresAt: requestTime + result.expiresIn * 1000,
			};
		}

		try {
			await onTokenRefresh({ ...this.#unsavedTokens });
		} catch (error) {
			throw new Error(
				`Failed to save refreshed Twitter tokens: ${/** @type {Error} */ (error).message}`,
			);
		}

		this.#tokens = this.#unsavedTokens;
		this.#unsavedTokens = undefined;
		this.#client = new TwitterApi(this.#tokens.accessToken);

		return this.#tokens;
	}

	/**
	 * Determines if the OAuth 2.0 access token has to be refreshed before it
	 * can be used.
	 * @returns {boolean} True if the access token has to be refreshed.
	 */
	#needsRefresh() {
		const expiresAt = this.#tokens?.expiresAt ?? this.#options.expiresAt;

		return Boolean(
			this.#refreshPromise ||
				this.#unsavedTokens ||
				!this.#client ||
				expiresAt === undefined ||
				isExpiring(expiresAt),
		);
	}

	/**
	 * Gets the API client, refreshing the OAuth 2.0 access token first when
	 * it's missing or about to expire.
	 * @returns {Promise<TwitterApi>} The API client.
	 * @throws {Error} When the access token has expired and can't be refreshed.
	 */
	async #getClient() {
		if (this.#options.refreshToken) {
			// check again after each refresh because saving the tokens can take
			// longer than the access token lasts
			for (let refreshCount = 0; this.#needsRefresh(); refreshCount++) {
				if (refreshCount === 2) {
					throw new Error(
						"Twitter access token expired while saving the refreshed tokens.",
					);
				}

				await this.refreshAccessToken();
			}
		} else if (isExpiring(this.#options.expiresAt)) {
			throw new Error(
				"Twitter access token has expired. Provide a new access token or a refresh token.",
			);
		}

		return /** @type {TwitterApi} */ (this.#client);
	}

	/**
	 * Posts a message to Twitter.
	 * @param {string} message The message to tweet.
	 * @param {PostOptions} [postOptions] Additional options for the post.
	 * @returns {Promise<object>} A promise that resolves with the tweet data.
	 */
	async post(message, postOptions) {
		if (!message) {
			throw new TypeError("Missing message to tweet.");
		}

		validatePostOptions(postOptions);

		postOptions?.signal?.throwIfAborted();

		const client = await this.#getClient();

		postOptions?.signal?.throwIfAborted();

		// if there are images, upload them first
		if (postOptions?.images?.length) {
			const mediaIds = await Promise.all(
				postOptions.images.map(image =>
					client.v2
						.uploadMedia(Buffer.from(image.data), {
							media_type: getImageMimeType(image.data),
						})
						.then(mediaId => {
							if (image.alt) {
								// https://docs.x.com/x-api/media/metadata-create
								return client.v2
									.post("media/metadata", {
										id: mediaId,
										metadata: {
											alt_text: {
												text: image.alt,
											},
										},
									})
									.then(() => mediaId);
							}

							return mediaId;
						}),
				),
			);

			postOptions?.signal?.throwIfAborted();

			return client.v2.tweet(message, {
				media: {
					media_ids: /** @type {TwitterMediaIdArray} */ (mediaIds),
				},
			});
		}

		return client.v2.tweet(message);
	}

	/**
	 * Extracts a URL from a Twitter API response.
	 * @param {TwitterPostResponse} response The response from the Twitter API post request.
	 * @returns {string} The URL for the tweet.
	 */
	getUrlFromResponse(response) {
		if (!response?.data?.id) {
			throw new Error("Tweet ID not found in response");
		}

		// This format works without knowing the username - Twitter will redirect appropriately
		return `https://x.com/i/web/status/${response.data.id}`;
	}

	/**
	 * Maximum length of a tweet in characters.
	 * @type {number}
	 * @const
	 */
	MAX_MESSAGE_LENGTH = 280;

	/**
	 * Calculates the length of a message according to Twitter's algorithm.
	 * URLs are counted as 23 characters for http:// or https:// URLs regardless of their actual length.
	 * @param {string} message The message to calculate the length of.
	 * @returns {number} The calculated length of the message.
	 */
	calculateMessageLength(message) {
		// Replace URLs with 23 characters (Twitter's t.co length)
		const urlAdjusted = message.replace(
			/https?:\/\/[^\s]+/g,
			"x".repeat(23),
		);
		return [...urlAdjusted].length;
	}
}
