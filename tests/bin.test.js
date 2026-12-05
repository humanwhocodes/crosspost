/**
 * @fileoverview Tests for the bin file.
 * @author Nicholas C. Zakas
 */

/* global clearTimeout, fetch */

//-----------------------------------------------------------------------------
// Imports
//-----------------------------------------------------------------------------

import { strict as assert } from "node:assert";
import { fork } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import os from "node:os";

//-----------------------------------------------------------------------------
// Data
//-----------------------------------------------------------------------------

const executablePath = path.resolve("src/bin.js");
const builtExecutablePath = path.resolve("dist/bin.js");
const mockTwitterPath = path.resolve("tests/fixtures/mock-twitter.cjs");

//-----------------------------------------------------------------------------
// Helpers
//-----------------------------------------------------------------------------

/**
 * Gets a port that's free on 127.0.0.1.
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
 * Runs the built executable with the Twitter API mocked.
 * @param {string[]} args The command line arguments.
 * @param {Record<string, string>} env The environment variables.
 * @param {(stderr: string) => void} [onStderr] Receives the error output so far whenever there's more.
 * @returns {Promise<{code: number, stdout: string, stderr: string}>} The exit code and the output.
 */
function runWithMockTwitter(args, env, onStderr) {
	return new Promise((resolve, reject) => {
		const child = fork(builtExecutablePath, args, {
			env,
			execArgv: ["--require", mockTwitterPath],
			stdio: "pipe",
		});

		let stdout = "";
		let stderr = "";

		child.stdout.on("data", data => {
			stdout += data.toString();
		});

		child.stderr.on("data", data => {
			stderr += data.toString();
			onStderr?.(stderr);
		});

		child.on("error", reject);
		child.on("exit", code => {
			resolve({ code, stdout, stderr });
		});
	});
}

//-----------------------------------------------------------------------------
// Tests
//-----------------------------------------------------------------------------

describe("bin", function () {
	it("should not print anything to stdout", done => {
		const child = fork(executablePath, ["--mcp", "-l"], {
			env: {
				LINKEDIN_ACCESS_TOKEN: "foo",
			},
			stdio: "pipe",
		});

		const tid = setTimeout(() => {
			child.kill();
		}, 500);

		let failed;

		// check if anything comes out on stdout and fail if so
		child.stdout.on("data", data => {
			clearTimeout(tid);
			failed = data;
			child.kill();
		});

		child.on("exit", () => {
			clearTimeout(tid);

			if (failed) {
				assert.fail(`stdout was not empty:${failed}`);
			}

			done();
		});
	});

	describe("version flag", function () {
		it("should display version with --version flag", done => {
			const child = fork(builtExecutablePath, ["--version"], {
				stdio: "pipe",
			});

			let output = "";

			child.stdout.on("data", data => {
				output += data.toString();
			});

			child.on("exit", code => {
				assert.strictEqual(code, 0);
				assert.match(output.trim(), /^\d+\.\d+\.\d+$/);
				done();
			});
		});

		it("should display version with -v flag", done => {
			const child = fork(builtExecutablePath, ["-v"], {
				stdio: "pipe",
			});

			let output = "";

			child.stdout.on("data", data => {
				output += data.toString();
			});

			child.on("exit", code => {
				assert.strictEqual(code, 0);
				assert.match(output.trim(), /^\d+\.\d+\.\d+$/);
				done();
			});
		});

		it("should display correct version from package.json", done => {
			// Read the actual version from package.json
			const packagePath = path.resolve("package.json");
			const packageJson = JSON.parse(
				fs.readFileSync(packagePath, "utf8"),
			);
			const expectedVersion = packageJson.version;

			const child = fork(builtExecutablePath, ["--version"], {
				stdio: "pipe",
			});

			let output = "";

			child.stdout.on("data", data => {
				output += data.toString();
			});

			child.on("exit", code => {
				assert.strictEqual(code, 0);
				assert.strictEqual(output.trim(), expectedVersion);
				done();
			});
		});
	});

	describe("image flags", function () {
		it("should exit with an error when --image and --image-url are both used", done => {
			const child = fork(
				builtExecutablePath,
				[
					"-t",
					"--image",
					"photo.png",
					"--image-url",
					"https://example.com/photo.png",
					"Hello",
				],
				{
					stdio: "pipe",
				},
			);

			let errorOutput = "";

			child.stderr.on("data", data => {
				errorOutput += data.toString();
			});

			child.on("exit", code => {
				assert.strictEqual(code, 1);
				assert.match(
					errorOutput,
					/--image and --image-url cannot be used together/u,
				);
				done();
			});
		});

		it("should exit with an error when --image-url is not an http or https URL", done => {
			const child = fork(
				builtExecutablePath,
				["-t", "--image-url", "file:///etc/passwd", "Hello"],
				{
					env: {
						TWITTER_API_CONSUMER_KEY: "foo",
						TWITTER_API_CONSUMER_SECRET: "foo",
						TWITTER_ACCESS_TOKEN_KEY: "foo",
						TWITTER_ACCESS_TOKEN_SECRET: "foo",
					},
					stdio: "pipe",
				},
			);

			let errorOutput = "";

			child.stderr.on("data", data => {
				errorOutput += data.toString();
			});

			child.on("exit", code => {
				assert.strictEqual(code, 1);
				assert.match(
					errorOutput,
					/Error downloading image: Unsupported URL protocol: file:/u,
				);
				done();
			});
		});
	});

	describe("Twitter OAuth 2.0", function () {
		let directory;
		let tokenFile;

		beforeEach(() => {
			directory = fs.mkdtempSync(path.join(os.tmpdir(), "crosspost-"));
			tokenFile = path.join(directory, "tokens.json");
		});

		afterEach(() => {
			fs.rmSync(directory, { recursive: true, force: true });
		});

		it("should post to Twitter with TWITTER_ACCESS_TOKEN", async () => {
			const { code, stdout } = await runWithMockTwitter(["-t", "Hello"], {
				TWITTER_ACCESS_TOKEN: "PRIVATE_ACCESS_TOKEN",
				// empty variables, such as from missing CI secrets, are ignored
				TWITTER_API_CONSUMER_KEY: "",
				TWITTER_API_CONSUMER_SECRET: "",
				TWITTER_ACCESS_TOKEN_KEY: "",
				TWITTER_ACCESS_TOKEN_SECRET: "",
			});

			assert.strictEqual(code, 0);
			assert.match(stdout, /https:\/\/x\.com\/i\/web\/status\/12345/u);
		});

		it("should save refreshed Twitter tokens before posting", async () => {
			const { code } = await runWithMockTwitter(["-t", "Hello"], {
				CROSSPOST_TEST_TWITTER: "save-before-post",
				TWITTER_CLIENT_ID: "client-id",
				TWITTER_REFRESH_TOKEN: "PRIVATE_REFRESH_TOKEN",
				TWITTER_TOKEN_FILE: tokenFile,
			});

			assert.strictEqual(code, 0);
			assert.strictEqual(
				JSON.parse(fs.readFileSync(tokenFile, "utf8")).refreshToken,
				"PRIVATE_NEW_REFRESH_TOKEN",
			);
		});

		it("should refresh Twitter tokens without posting with --twitter-refresh", async () => {
			fs.writeFileSync(
				tokenFile,
				JSON.stringify({
					accessToken: "PRIVATE_ACCESS_TOKEN",
					refreshToken: "PRIVATE_REFRESH_TOKEN",
					expiresAt: Date.now() + 60 * 60 * 1000,
				}),
			);

			const { code, stdout } = await runWithMockTwitter(
				["--twitter-refresh", "--twitter-token-file", tokenFile],
				{
					TWITTER_CLIENT_ID: "client-id",
					TWITTER_CLIENT_SECRET: "PRIVATE_CLIENT_SECRET",
				},
			);

			assert.strictEqual(code, 0);
			assert.strictEqual(
				stdout.trim(),
				`Twitter tokens refreshed and saved to ${tokenFile}.`,
			);
			assert.strictEqual(
				JSON.parse(fs.readFileSync(tokenFile, "utf8")).refreshToken,
				"PRIVATE_NEW_REFRESH_TOKEN",
			);
		});

		it("should save Twitter tokens with --twitter-auth", async () => {
			const redirectUri = `http://127.0.0.1:${await getFreePort()}/callback`;
			let callback;

			const { code, stdout } = await runWithMockTwitter(
				[
					"--twitter-auth",
					"--twitter-token-file",
					tokenFile,
					"--twitter-redirect-uri",
					redirectUri,
				],
				{
					TWITTER_CLIENT_ID: "client-id",
				},
				stderr => {
					const url = /^(https:\/\/x\.com\/\S+)\n/mu.exec(
						stderr,
					)?.[1];

					// redirect to the callback like Twitter does after authorization
					if (url && !callback) {
						const state = new URL(url).searchParams.get("state");
						callback = fetch(
							`${redirectUri}?code=code&state=${state}`,
						);
					}
				},
			);

			assert.strictEqual(code, 0);
			assert.strictEqual(
				stdout.trim(),
				`Twitter tokens saved to ${tokenFile}.`,
			);
			assert.ok((await callback).ok);

			const tokens = JSON.parse(fs.readFileSync(tokenFile, "utf8"));
			assert.strictEqual(tokens.accessToken, "PRIVATE_NEW_ACCESS_TOKEN");
			assert.strictEqual(
				tokens.refreshToken,
				"PRIVATE_NEW_REFRESH_TOKEN",
			);
		});

		it("should exit with an error when Twitter OAuth 1.0a and OAuth 2.0 credentials are combined", async () => {
			const { code, stderr } = await runWithMockTwitter(["-t", "Hello"], {
				TWITTER_ACCESS_TOKEN: "PRIVATE_ACCESS_TOKEN",
				TWITTER_API_CONSUMER_KEY: "foo",
				TWITTER_API_CONSUMER_SECRET: "foo",
				TWITTER_ACCESS_TOKEN_KEY: "foo",
				TWITTER_ACCESS_TOKEN_SECRET: "foo",
			});

			assert.strictEqual(code, 1);
			assert.match(
				stderr,
				/Cannot combine Twitter OAuth 1\.0a and OAuth 2\.0 credentials/u,
			);
		});

		it("should exit with an error when TWITTER_CLIENT_ID is used with OAuth 1.0a credentials", async () => {
			const { code, stderr } = await runWithMockTwitter(["-t", "Hello"], {
				TWITTER_CLIENT_ID: "client-id",
				TWITTER_API_CONSUMER_KEY: "foo",
				TWITTER_API_CONSUMER_SECRET: "foo",
				TWITTER_ACCESS_TOKEN_KEY: "foo",
				TWITTER_ACCESS_TOKEN_SECRET: "foo",
			});

			assert.strictEqual(code, 1);
			assert.match(
				stderr,
				/Cannot combine Twitter OAuth 1\.0a and OAuth 2\.0 credentials/u,
			);
		});

		it("should exit with an error when TWITTER_ACCESS_TOKEN is used with TWITTER_CLIENT_ID", async () => {
			const { code, stderr } = await runWithMockTwitter(["-t", "Hello"], {
				TWITTER_ACCESS_TOKEN: "PRIVATE_ACCESS_TOKEN",
				TWITTER_CLIENT_ID: "client-id",
			});

			assert.strictEqual(code, 1);
			assert.match(
				stderr,
				/TWITTER_ACCESS_TOKEN cannot be used with a Twitter token file, TWITTER_REFRESH_TOKEN, TWITTER_CLIENT_ID, or TWITTER_CLIENT_SECRET/u,
			);
		});

		it("should exit with an error when TWITTER_REFRESH_TOKEN is used without a token file", async () => {
			const { code, stderr } = await runWithMockTwitter(["-t", "Hello"], {
				TWITTER_CLIENT_ID: "client-id",
				TWITTER_REFRESH_TOKEN: "PRIVATE_REFRESH_TOKEN",
			});

			assert.strictEqual(code, 1);
			assert.match(
				stderr,
				/Twitter token refresh requires --twitter-token-file or TWITTER_TOKEN_FILE/u,
			);
		});

		it("should exit with an error when --twitter-refresh is used without a token file", async () => {
			const { code, stderr } = await runWithMockTwitter(
				["--twitter-refresh"],
				{
					TWITTER_CLIENT_ID: "client-id",
				},
			);

			assert.strictEqual(code, 1);
			assert.match(
				stderr,
				/Twitter token refresh requires --twitter-token-file or TWITTER_TOKEN_FILE/u,
			);
		});

		it("should exit with an error before refreshing when Twitter tokens can't be saved", async () => {
			const { code, stderr } = await runWithMockTwitter(
				["--twitter-refresh"],
				{
					TWITTER_CLIENT_ID: "client-id",
					TWITTER_REFRESH_TOKEN: "PRIVATE_REFRESH_TOKEN",
					TWITTER_TOKEN_FILE: path.join(
						directory,
						"missing",
						"tokens.json",
					),
				},
			);

			assert.strictEqual(code, 1);
			assert.match(stderr, /^Error: Twitter tokens cannot be saved: /u);
		});

		it("should exit with an error when --twitter-auth is used with a message", async () => {
			const { code, stderr } = await runWithMockTwitter(
				["--twitter-auth", "Hello"],
				{},
			);

			assert.strictEqual(code, 1);
			assert.match(
				stderr,
				/--twitter-auth and --twitter-refresh cannot be used with --mcp or a message/u,
			);
		});

		it("should exit with an error when the Twitter redirect URI isn't local", async () => {
			const { code, stderr } = await runWithMockTwitter(
				[
					"--twitter-auth",
					"--twitter-token-file",
					tokenFile,
					"--twitter-redirect-uri",
					"https://example.com/callback",
				],
				{
					TWITTER_CLIENT_ID: "client-id",
				},
			);

			assert.strictEqual(code, 1);
			assert.match(
				stderr,
				/Error authorizing Twitter: Unsupported redirect URI: https:\/\/example\.com\/callback/u,
			);
		});

		it("should not print Twitter credentials when the refresh fails", async () => {
			const { code, stdout, stderr } = await runWithMockTwitter(
				["-t", "Hello"],
				{
					CROSSPOST_TEST_TWITTER: "refresh-error",
					TWITTER_CLIENT_ID: "client-id",
					TWITTER_CLIENT_SECRET: "PRIVATE_CLIENT_SECRET",
					TWITTER_REFRESH_TOKEN: "PRIVATE_REFRESH_TOKEN",
					TWITTER_TOKEN_FILE: tokenFile,
				},
			);

			assert.strictEqual(code, 1);
			assert.match(stderr, /Value passed for the token was invalid/u);
			assert.doesNotMatch(stdout + stderr, /PRIVATE_/u);
		});

		it("should not print the Twitter access token when posting fails", async () => {
			const { code, stdout, stderr } = await runWithMockTwitter(
				["-t", "Hello"],
				{
					CROSSPOST_TEST_TWITTER: "post-error",
					TWITTER_ACCESS_TOKEN: "PRIVATE_ACCESS_TOKEN",
				},
			);

			assert.strictEqual(code, 1);
			assert.match(stderr, /Request failed with code 401/u);
			assert.doesNotMatch(stdout + stderr, /PRIVATE_/u);
		});
	});
});
