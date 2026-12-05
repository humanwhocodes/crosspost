/**
 * @fileoverview Mocks the Twitter API in the CLI tests. The tests preload it
 * with --require, so it's CommonJS, and the .cjs extension also keeps mocha
 * from running it as a test file.
 */

const fs = require("node:fs");
const nock = require("nock");

const scenario = process.env.CROSSPOST_TEST_TWITTER;

nock.disableNetConnect();

nock("https://api.x.com")
	.post("/2/oauth2/token")
	.reply(() => {
		if (scenario === "refresh-error") {
			return [
				400,
				{
					error: "invalid_request",
					error_description:
						"Value passed for the token was invalid.",
				},
			];
		}

		return [
			200,
			{
				token_type: "bearer",
				expires_in: 7200,
				access_token: "PRIVATE_NEW_ACCESS_TOKEN",
				scope: "tweet.read tweet.write users.read media.write offline.access",
				refresh_token: "PRIVATE_NEW_REFRESH_TOKEN",
			},
		];
	});

nock("https://api.x.com")
	.post("/2/tweets")
	.reply(() => {
		if (scenario === "post-error") {
			return [
				401,
				{
					title: "Unauthorized",
					detail: "Unauthorized",
					type: "about:blank",
					status: 401,
				},
			];
		}

		// refreshed tokens must be saved before posting
		if (scenario === "save-before-post") {
			const tokens = JSON.parse(
				fs.readFileSync(process.env.TWITTER_TOKEN_FILE, "utf8"),
			);

			if (tokens.refreshToken !== "PRIVATE_NEW_REFRESH_TOKEN") {
				return [500, {}];
			}
		}

		return [201, { data: { id: "12345", text: "Hello" } }];
	});
