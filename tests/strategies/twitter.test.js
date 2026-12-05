/**
 * @fileoverview Tests for the TwitterStrategy class.
 * @author Nicholas C. Zakas
 */

//-----------------------------------------------------------------------------
// Requirements
//-----------------------------------------------------------------------------

import { TwitterStrategy } from "../../src/strategies/twitter.js";
import nock from "nock";
import assert from "node:assert";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";

//-----------------------------------------------------------------------------
// Helpers
//-----------------------------------------------------------------------------

const message = "Tweet!";
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FIXTURES_DIR = path.join(__dirname, "..", "fixtures", "images");
const tokenResponse = {
	token_type: "bearer",
	expires_in: 7200,
	access_token: "new-access-token",
	scope: "tweet.read tweet.write users.read media.write offline.access",
	refresh_token: "new-refresh-token",
};

//-----------------------------------------------------------------------------
// Tests
//-----------------------------------------------------------------------------

describe("TwitterStrategy", () => {
	before(() => {
		nock.disableNetConnect();
	});

	afterEach(() => {
		nock.cleanAll();
	});

	after(() => {
		nock.enableNetConnect();
	});

	describe("constructor", () => {
		it("should throw an error when the access token key is missing", () => {
			assert.throws(() => {
				new TwitterStrategy({
					accessTokenSecret: "foo",
					apiConsumerKey: "bar",
					apiConsumerSecret: "baz",
				});
			}, /access token key/i);
		});

		it("should throw an error when the access token secret is missing", () => {
			assert.throws(() => {
				new TwitterStrategy({
					accessTokenKey: "foo",
					apiConsumerKey: "bar",
					apiConsumerSecret: "baz",
				});
			}, /access token secret/i);
		});

		it("should throw an error when the consumer key is missing", () => {
			assert.throws(() => {
				new TwitterStrategy({
					accessTokenKey: "foo",
					accessTokenSecret: "bar",
					apiConsumerSecret: "baz",
				});
			}, /consumer key/i);
		});

		it("should throw an error when the consumer secret is missing", () => {
			assert.throws(() => {
				new TwitterStrategy({
					accessTokenKey: "foo",
					accessTokenSecret: "bar",
					apiConsumerKey: "baz",
				});
			}, /consumer secret/i);
		});

		it("should create an instance with correct id and name", () => {
			const strategy = new TwitterStrategy({
				accessTokenKey: "foo",
				accessTokenSecret: "bar",
				apiConsumerKey: "baz",
				apiConsumerSecret: "qux",
			});
			assert.strictEqual(strategy.id, "twitter");
			assert.strictEqual(strategy.name, "X (formerly Twitter)");
		});

		it("should throw an error when OAuth 1.0a and OAuth 2.0 options are combined", () => {
			assert.throws(
				() => {
					new TwitterStrategy({
						accessToken: "foo",
						apiConsumerKey: "bar",
					});
				},
				{
					name: "TypeError",
					message:
						"Cannot combine Twitter OAuth 1.0a and OAuth 2.0 options.",
				},
			);
		});

		it("should throw an error when the client ID is missing", () => {
			assert.throws(
				() => {
					new TwitterStrategy({
						refreshToken: "foo",
						onTokenRefresh() {},
					});
				},
				{
					name: "TypeError",
					message: "Missing Twitter client ID.",
				},
			);
		});

		it("should throw an error when the refresh token is missing", () => {
			assert.throws(
				() => {
					new TwitterStrategy({
						clientId: "foo",
						onTokenRefresh() {},
					});
				},
				{
					name: "TypeError",
					message: "Missing Twitter refresh token.",
				},
			);
		});

		it("should throw an error when the token refresh callback is missing", () => {
			assert.throws(
				() => {
					new TwitterStrategy({
						clientId: "foo",
						refreshToken: "bar",
					});
				},
				{
					name: "TypeError",
					message: "Missing Twitter token refresh callback.",
				},
			);
		});

		it("should throw an error when expiresAt isn't a number", () => {
			assert.throws(
				() => {
					new TwitterStrategy({
						accessToken: "foo",
						expiresAt: "123",
					});
				},
				{
					name: "TypeError",
					message: "Twitter expiresAt must be a number.",
				},
			);
		});
	});

	// this test fails in Bun for some reason -- investigate later
	if (!globalThis.Bun) {
		it("should send a tweet when there's a message and tokens", async () => {
			nock("https://api.x.com", {
				reqheaders: {
					authorization: /OAuth oauth_consumer_key="baz"/,
				},
			})
				.post("/2/tweets")
				.reply(200, { result: "Success!" });

			const strategy = new TwitterStrategy({
				accessTokenKey: "foo",
				accessTokenSecret: "bar",
				apiConsumerKey: "baz",
				apiConsumerSecret: "bar",
			});

			const response = await strategy.post(message);
			assert.strictEqual(response.result, "Success!");
		});

		it("should send a tweet with images when there's a message and images", async () => {
			const imagePath = path.join(FIXTURES_DIR, "smiley.png");
			const imageData = new Uint8Array(await fs.readFile(imagePath));

			// takes three calls to upload a small image

			nock("https://api.x.com")
				.post("/2/media/upload/initialize")
				.reply(200, { data: { id: "12345" } });

			nock("https://api.x.com")
				.post("/2/media/upload/12345/append")
				.reply(200, { data: { id: "12345" } });

			nock("https://api.x.com")
				.post("/2/media/upload/12345/finalize")
				.reply(200, { data: { id: "12345" } });

			nock("https://api.x.com")
				.post("/2/media/metadata")
				.reply((uri, body) => {
					assert.deepStrictEqual(body, {
						id: "12345",
						metadata: {
							alt_text: {
								text: "Test image",
							},
						},
					});
					return [200, { data: { id: "12345" } }];
				});

			nock("https://api.x.com", {
				reqheaders: {
					authorization: /OAuth oauth_consumer_key="baz"/,
				},
			})
				.post("/2/tweets")
				.reply((uri, body) => {
					assert.deepStrictEqual(body, {
						text: message,
						media: {
							media_ids: ["12345"],
						},
					});

					return [
						200,
						{
							data: {
								id: "12345",
								text: message,
							},
						},
					];
				});

			const strategy = new TwitterStrategy({
				accessTokenKey: "foo",
				accessTokenSecret: "bar",
				apiConsumerKey: "baz",
				apiConsumerSecret: "bar",
			});

			const response = await strategy.post(message, {
				images: [
					{
						data: imageData,
						alt: "Test image",
					},
				],
			});

			assert.deepStrictEqual(response.data, {
				id: "12345",
				text: message,
			});
		});

		it("should abort when signal is triggered", async () => {
			const signal = AbortSignal.abort("Aborted");

			nock("https://api.x.com", {
				reqheaders: {
					authorization: /OAuth oauth_consumer_key="baz"/,
				},
			})
				.post("/2/tweets")
				.delay(100)
				.reply(() => {
					return [200, { result: "Success!" }];
				});

			const strategy = new TwitterStrategy({
				accessTokenKey: "foo",
				accessTokenSecret: "bar",
				apiConsumerKey: "baz",
				apiConsumerSecret: "bar",
			});

			await assert.rejects(async () => {
				await strategy.post("Hello, world!", { signal });
			}, /Aborted/);
		});

		describe("getUrlFromResponse", function () {
			let strategy;

			beforeEach(function () {
				strategy = new TwitterStrategy({
					accessTokenKey: "foo",
					accessTokenSecret: "bar",
					apiConsumerKey: "baz",
					apiConsumerSecret: "bar",
				});
			});

			it("should generate the correct URL from a response", function () {
				const response = {
					data: {
						id: "1234567890",
					},
				};

				const url = strategy.getUrlFromResponse(response);
				assert.strictEqual(
					url,
					"https://x.com/i/web/status/1234567890",
				);
			});

			it("should throw an error when tweet ID is missing", function () {
				const response = {
					data: {},
				};

				assert.throws(() => {
					strategy.getUrlFromResponse(response);
				}, /Tweet ID not found in response/);
			});

			it("should throw an error when the response is null", function () {
				assert.throws(() => {
					strategy.getUrlFromResponse(null);
				}, /Tweet ID not found in response/);
			});
		});
	}

	it("should send a tweet with an OAuth 2.0 access token", async () => {
		nock("https://api.x.com", {
			reqheaders: {
				authorization: "Bearer access-token",
			},
		})
			.post("/2/tweets", { text: message })
			.reply(201, { data: { id: "12345", text: message } });

		const strategy = new TwitterStrategy({
			accessToken: "access-token",
		});

		const response = await strategy.post(message);
		assert.deepStrictEqual(response.data, { id: "12345", text: message });
	});

	it("should save refreshed OAuth 2.0 tokens before sending a tweet", async () => {
		const events = [];

		nock("https://api.x.com")
			.post("/2/oauth2/token")
			.reply(200, tokenResponse);

		nock("https://api.x.com", {
			reqheaders: {
				authorization: "Bearer new-access-token",
			},
		})
			.post("/2/tweets")
			.reply(() => {
				events.push("tweet");
				return [201, { data: { id: "12345", text: message } }];
			});

		const strategy = new TwitterStrategy({
			clientId: "client-id",
			refreshToken: "refresh-token",
			async onTokenRefresh() {
				await new Promise(resolve => setTimeout(resolve, 10));
				events.push("save");
			},
		});

		await strategy.post(message);
		assert.deepStrictEqual(events, ["save", "tweet"]);
	});

	it("should share one OAuth 2.0 token refresh between concurrent tweets", async () => {
		nock("https://api.x.com")
			.post("/2/oauth2/token")
			.reply(200, tokenResponse);

		nock("https://api.x.com", {
			reqheaders: {
				authorization: "Bearer new-access-token",
			},
		})
			.post("/2/tweets")
			.twice()
			.reply(201, { data: { id: "12345", text: message } });

		let saveCount = 0;
		const strategy = new TwitterStrategy({
			clientId: "client-id",
			refreshToken: "refresh-token",
			onTokenRefresh() {
				saveCount++;
			},
		});

		await Promise.all([strategy.post(message), strategy.post(message)]);
		assert.strictEqual(saveCount, 1);
	});

	it("should refresh the OAuth 2.0 access token again if it expired before the tokens were saved", async () => {
		nock("https://api.x.com")
			.post(
				"/2/oauth2/token",
				body => body.refresh_token === "refresh-token",
			)
			.reply(200, { ...tokenResponse, expires_in: 1 })
			.post(
				"/2/oauth2/token",
				body => body.refresh_token === "new-refresh-token",
			)
			.reply(200, {
				...tokenResponse,
				access_token: "newer-access-token",
				refresh_token: "newer-refresh-token",
			});

		nock("https://api.x.com", {
			reqheaders: {
				authorization: "Bearer newer-access-token",
			},
		})
			.post("/2/tweets")
			.reply(201, { data: { id: "12345", text: message } });

		let saveCount = 0;
		const strategy = new TwitterStrategy({
			clientId: "client-id",
			refreshToken: "refresh-token",
			onTokenRefresh() {
				saveCount++;

				if (saveCount === 1) {
					throw new Error("Disk full");
				}
			},
		});

		await assert.rejects(strategy.post(message), {
			name: "Error",
			message: "Failed to save refreshed Twitter tokens: Disk full",
		});

		await strategy.post(message);
		assert.strictEqual(saveCount, 3);
	});

	it("should refresh the OAuth 2.0 access token again if it expired while the tokens were saved", async () => {
		// an access token that expires in a second is already treated as expired
		nock("https://api.x.com")
			.post(
				"/2/oauth2/token",
				body => body.refresh_token === "refresh-token",
			)
			.reply(200, { ...tokenResponse, expires_in: 1 })
			.post(
				"/2/oauth2/token",
				body => body.refresh_token === "new-refresh-token",
			)
			.reply(200, {
				...tokenResponse,
				access_token: "newer-access-token",
				refresh_token: "newer-refresh-token",
			});

		nock("https://api.x.com", {
			reqheaders: {
				authorization: "Bearer newer-access-token",
			},
		})
			.post("/2/tweets")
			.reply(201, { data: { id: "12345", text: message } });

		const savedRefreshTokens = [];
		const strategy = new TwitterStrategy({
			clientId: "client-id",
			refreshToken: "refresh-token",
			onTokenRefresh(tokens) {
				savedRefreshTokens.push(tokens.refreshToken);
			},
		});

		await strategy.post(message);
		assert.deepStrictEqual(savedRefreshTokens, [
			"new-refresh-token",
			"newer-refresh-token",
		]);
	});

	it("should throw an error when the OAuth 2.0 access token keeps expiring while the tokens are saved", async () => {
		nock("https://api.x.com")
			.post("/2/oauth2/token")
			.twice()
			.reply(200, { ...tokenResponse, expires_in: 1 });

		const strategy = new TwitterStrategy({
			clientId: "client-id",
			refreshToken: "refresh-token",
			onTokenRefresh() {},
		});

		await assert.rejects(strategy.post(message), {
			name: "Error",
			message:
				"Twitter access token expired while saving the refreshed tokens.",
		});
	});

	it("should not refresh an unexpired OAuth 2.0 access token", async () => {
		nock("https://api.x.com", {
			reqheaders: {
				authorization: "Bearer access-token",
			},
		})
			.post("/2/tweets")
			.reply(201, { data: { id: "12345", text: message } });

		const strategy = new TwitterStrategy({
			clientId: "client-id",
			accessToken: "access-token",
			refreshToken: "refresh-token",
			expiresAt: Date.now() + 60 * 60 * 1000,
			onTokenRefresh() {
				assert.fail("Tokens shouldn't be refreshed.");
			},
		});

		await strategy.post(message);
	});

	it("should throw an error when the OAuth 2.0 access token has expired", async () => {
		const strategy = new TwitterStrategy({
			accessToken: "access-token",
			expiresAt: Date.now() - 1000,
		});

		await assert.rejects(strategy.post(message), {
			name: "Error",
			message:
				"Twitter access token has expired. Provide a new access token or a refresh token.",
		});
	});

	it("should not refresh the OAuth 2.0 access token when the signal is aborted", async () => {
		const strategy = new TwitterStrategy({
			clientId: "client-id",
			refreshToken: "refresh-token",
			onTokenRefresh() {
				assert.fail("Tokens shouldn't be refreshed.");
			},
		});

		await assert.rejects(
			strategy.post(message, { signal: AbortSignal.abort("Aborted") }),
			/Aborted/,
		);
	});

	it("should send a tweet with images using an OAuth 2.0 access token", async () => {
		const imagePath = path.join(FIXTURES_DIR, "smiley.png");
		const imageData = new Uint8Array(await fs.readFile(imagePath));

		nock("https://api.x.com", {
			reqheaders: {
				authorization: "Bearer access-token",
			},
		})
			.post("/2/media/upload/initialize")
			.reply(200, { data: { id: "12345" } })
			.post("/2/media/upload/12345/append")
			.reply(200, { data: { id: "12345" } })
			.post("/2/media/upload/12345/finalize")
			.reply(200, { data: { id: "12345" } })
			.post("/2/media/metadata", {
				id: "12345",
				metadata: {
					alt_text: {
						text: "Test image",
					},
				},
			})
			.reply(200, { data: { id: "12345" } })
			.post("/2/tweets", {
				text: message,
				media: {
					media_ids: ["12345"],
				},
			})
			.reply(201, { data: { id: "12345", text: message } });

		const strategy = new TwitterStrategy({
			accessToken: "access-token",
		});

		const response = await strategy.post(message, {
			images: [
				{
					data: imageData,
					alt: "Test image",
				},
			],
		});

		assert.deepStrictEqual(response.data, { id: "12345", text: message });
	});

	it("should throw the Twitter API error when a tweet is rejected", async () => {
		nock("https://api.x.com").post("/2/tweets").reply(403, {
			title: "Forbidden",
			detail: "You are not allowed to create a Tweet with duplicate content.",
			type: "about:blank",
			status: 403,
		});

		const strategy = new TwitterStrategy({
			accessToken: "access-token",
		});

		await assert.rejects(strategy.post(message), {
			code: 403,
			message:
				"Request failed with code 403 - Forbidden: You are not allowed to create a Tweet with duplicate content.",
		});
	});

	it("should throw an error when the image type isn't supported", async () => {
		const strategy = new TwitterStrategy({
			accessToken: "access-token",
		});

		await assert.rejects(
			strategy.post(message, {
				images: [
					{
						// a WebP image starts with "RIFF"
						data: new Uint8Array([0x52, 0x49, 0x46, 0x46]),
					},
				],
			}),
			{
				name: "TypeError",
				message: "Unable to determine image type.",
			},
		);
	});

	describe("refreshAccessToken", () => {
		it("should refresh the tokens for a public client", async () => {
			nock("https://api.x.com", {
				badheaders: ["authorization"],
			})
				.post("/2/oauth2/token", {
					refresh_token: "refresh-token",
					grant_type: "refresh_token",
					client_id: "client-id",
				})
				.reply(200, tokenResponse);

			const strategy = new TwitterStrategy({
				clientId: "client-id",
				refreshToken: "refresh-token",
				onTokenRefresh() {},
			});

			const tokens = await strategy.refreshAccessToken();
			assert.strictEqual(tokens.accessToken, "new-access-token");
			assert.strictEqual(tokens.refreshToken, "new-refresh-token");
		});

		it("should refresh the tokens for a confidential client", async () => {
			nock("https://api.x.com", {
				reqheaders: {
					// base64 of "client-id:client-secret"
					authorization: "Basic Y2xpZW50LWlkOmNsaWVudC1zZWNyZXQ=",
				},
			})
				.post("/2/oauth2/token")
				.reply(200, tokenResponse);

			const strategy = new TwitterStrategy({
				clientId: "client-id",
				clientSecret: "client-secret",
				refreshToken: "refresh-token",
				onTokenRefresh() {},
			});

			const tokens = await strategy.refreshAccessToken();
			assert.strictEqual(tokens.accessToken, "new-access-token");
			assert.strictEqual(tokens.refreshToken, "new-refresh-token");
		});

		it("should save the new tokens before returning them", async () => {
			nock("https://api.x.com")
				.post("/2/oauth2/token")
				.reply(200, tokenResponse);

			let savedTokens;
			const strategy = new TwitterStrategy({
				clientId: "client-id",
				refreshToken: "refresh-token",
				async onTokenRefresh(tokens) {
					await new Promise(resolve => setTimeout(resolve, 10));
					savedTokens = tokens;
				},
			});

			const before = Date.now();
			const tokens = await strategy.refreshAccessToken();

			assert.deepStrictEqual(tokens, savedTokens);
			assert.ok(tokens.expiresAt >= before + 7200 * 1000);
			assert.ok(tokens.expiresAt <= Date.now() + 7200 * 1000);
		});

		it("should use the new refresh token for the next refresh", async () => {
			nock("https://api.x.com")
				.post(
					"/2/oauth2/token",
					body => body.refresh_token === "refresh-token",
				)
				.reply(200, tokenResponse)
				.post(
					"/2/oauth2/token",
					body => body.refresh_token === "new-refresh-token",
				)
				.reply(200, {
					...tokenResponse,
					refresh_token: "newer-refresh-token",
				});

			const strategy = new TwitterStrategy({
				clientId: "client-id",
				refreshToken: "refresh-token",
				onTokenRefresh() {},
			});

			await strategy.refreshAccessToken();
			const tokens = await strategy.refreshAccessToken();
			assert.strictEqual(tokens.refreshToken, "newer-refresh-token");
		});

		it("should share one refresh between concurrent calls", async () => {
			nock("https://api.x.com")
				.post("/2/oauth2/token")
				.reply(200, tokenResponse);

			let saveCount = 0;
			const strategy = new TwitterStrategy({
				clientId: "client-id",
				refreshToken: "refresh-token",
				onTokenRefresh() {
					saveCount++;
				},
			});

			const [first, second] = await Promise.all([
				strategy.refreshAccessToken(),
				strategy.refreshAccessToken(),
			]);

			assert.deepStrictEqual(first, second);
			assert.strictEqual(saveCount, 1);
		});

		it("should save the same tokens again after a failed save", async () => {
			nock("https://api.x.com")
				.post("/2/oauth2/token")
				.reply(200, tokenResponse);

			const savedTokens = [];
			const strategy = new TwitterStrategy({
				clientId: "client-id",
				refreshToken: "refresh-token",
				onTokenRefresh(tokens) {
					savedTokens.push(tokens);

					if (savedTokens.length === 1) {
						throw new Error("Disk full");
					}
				},
			});

			await assert.rejects(strategy.refreshAccessToken(), {
				name: "Error",
				message: "Failed to save refreshed Twitter tokens: Disk full",
			});

			const tokens = await strategy.refreshAccessToken();
			assert.deepStrictEqual(savedTokens, [tokens, tokens]);
		});

		it("should throw an error when Twitter rejects the refresh token", async () => {
			nock("https://api.x.com").post("/2/oauth2/token").reply(400, {
				error: "invalid_request",
				error_description: "Value passed for the token was invalid.",
			});

			const strategy = new TwitterStrategy({
				clientId: "client-id",
				refreshToken: "refresh-token",
				onTokenRefresh() {},
			});

			await assert.rejects(strategy.refreshAccessToken(), {
				name: "Error",
				message:
					"400: Failed to refresh Twitter access token: Value passed for the token was invalid.\nAuthorize again if the refresh token has expired or been revoked.",
			});
		});

		it("should throw an error when the refresh request fails", async () => {
			nock("https://api.x.com")
				.post("/2/oauth2/token")
				.replyWithError("socket hang up");

			const strategy = new TwitterStrategy({
				clientId: "client-id",
				refreshToken: "refresh-token",
				onTokenRefresh() {},
			});

			await assert.rejects(strategy.refreshAccessToken(), {
				name: "Error",
				message:
					"Failed to refresh Twitter access token: socket hang up",
			});
		});

		it("should throw an error when Twitter doesn't return a new refresh token", async () => {
			nock("https://api.x.com")
				.post("/2/oauth2/token")
				.reply(200, { ...tokenResponse, refresh_token: undefined });

			const strategy = new TwitterStrategy({
				clientId: "client-id",
				refreshToken: "refresh-token",
				onTokenRefresh() {
					assert.fail("Tokens shouldn't be saved.");
				},
			});

			await assert.rejects(strategy.refreshAccessToken(), {
				name: "Error",
				message: "Twitter didn't return a new refresh token.",
			});
		});

		it("should throw an error when there's no refresh token", async () => {
			const strategy = new TwitterStrategy({
				accessToken: "access-token",
			});

			await assert.rejects(strategy.refreshAccessToken(), {
				name: "Error",
				message: "Twitter token refresh requires a refresh token.",
			});
		});
	});

	describe("MAX_MESSAGE_LENGTH", () => {
		let strategy;
		beforeEach(() => {
			strategy = new TwitterStrategy({
				accessTokenKey: "foo",
				accessTokenSecret: "bar",
				apiConsumerKey: "baz",
				apiConsumerSecret: "qux",
			});
		});
		it("should have a MAX_MESSAGE_LENGTH property", () => {
			assert.ok(
				Object.prototype.hasOwnProperty.call(
					strategy,
					"MAX_MESSAGE_LENGTH",
				),
				"MAX_MESSAGE_LENGTH property is missing",
			);
			assert.strictEqual(typeof strategy.MAX_MESSAGE_LENGTH, "number");
		});
	});

	describe("calculateMessageLength", () => {
		let strategy;
		beforeEach(() => {
			strategy = new TwitterStrategy({
				accessTokenKey: "foo",
				accessTokenSecret: "bar",
				apiConsumerKey: "baz",
				apiConsumerSecret: "qux",
			});
		});
		it("should calculate length of plain text correctly", () => {
			const msg = "Hello world!";
			assert.strictEqual(
				strategy.calculateMessageLength(msg),
				msg.length,
			);
		});
		it("should count URLs as 23 characters", () => {
			const msg =
				"Check this out: https://example.com/abcde and http://foo.bar";
			const urlCount = 2;
			const expected =
				msg.replace(/https?:\/\/[^\s]+/g, "").length + urlCount * 23;
			assert.strictEqual(strategy.calculateMessageLength(msg), expected);
		});
	});
});
