/**
 * @fileoverview Tests for the Twitter token file utilities.
 */

//-----------------------------------------------------------------------------
// Imports
//-----------------------------------------------------------------------------

import assert from "node:assert";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
	readTwitterTokens,
	writeTwitterTokens,
} from "../../src/util/twitter-token-file.js";

//-----------------------------------------------------------------------------
// Helpers
//-----------------------------------------------------------------------------

const tokens = {
	accessToken: "access-token",
	refreshToken: "refresh-token",
	expiresAt: 1767225600000,
};

//-----------------------------------------------------------------------------
// Tests
//-----------------------------------------------------------------------------

describe("readTwitterTokens()", () => {
	let directory;
	let tokenFile;

	beforeEach(async () => {
		directory = await fs.mkdtemp(path.join(os.tmpdir(), "crosspost-"));
		tokenFile = path.join(directory, "tokens.json");
	});

	afterEach(async () => {
		await fs.rm(directory, { recursive: true, force: true });
	});

	it("should return the tokens from the file", async () => {
		await fs.writeFile(
			tokenFile,
			JSON.stringify({ ...tokens, scope: "tweet.write" }),
		);

		assert.deepStrictEqual(await readTwitterTokens(tokenFile), tokens);
	});

	it("should return undefined when the file doesn't exist", async () => {
		assert.strictEqual(await readTwitterTokens(tokenFile), undefined);
	});

	it("should throw an error without the file contents when the file isn't valid JSON", async () => {
		await fs.writeFile(tokenFile, '{"accessToken":"access-token"');

		await assert.rejects(readTwitterTokens(tokenFile), {
			name: "Error",
			message: `Twitter token file isn't valid JSON: ${tokenFile}`,
		});
	});

	it("should throw an error when a token is missing", async () => {
		await fs.writeFile(
			tokenFile,
			JSON.stringify({ ...tokens, refreshToken: undefined }),
		);

		await assert.rejects(readTwitterTokens(tokenFile), {
			name: "Error",
			message: `Twitter token file must contain accessToken, refreshToken, and expiresAt: ${tokenFile}`,
		});
	});
});

describe("writeTwitterTokens()", () => {
	let directory;
	let tokenFile;

	beforeEach(async () => {
		directory = await fs.mkdtemp(path.join(os.tmpdir(), "crosspost-"));
		tokenFile = path.join(directory, "tokens.json");
	});

	afterEach(async () => {
		await fs.rm(directory, { recursive: true, force: true });
	});

	it("should replace the file with the new tokens", async () => {
		await fs.writeFile(tokenFile, "{}");

		await writeTwitterTokens(tokenFile, tokens);

		assert.deepStrictEqual(
			JSON.parse(await fs.readFile(tokenFile, "utf8")),
			tokens,
		);
		assert.deepStrictEqual(await fs.readdir(directory), ["tokens.json"]);
	});

	it("should remove the temporary file when the file can't be replaced", async () => {
		// a file can't replace a directory
		await fs.mkdir(path.join(tokenFile, "tokens"), { recursive: true });

		await assert.rejects(writeTwitterTokens(tokenFile, tokens));
		assert.deepStrictEqual(await fs.readdir(directory), ["tokens.json"]);
	});

	// Windows doesn't support Unix file permissions
	if (process.platform !== "win32") {
		it("should make the file readable only by the current user", async () => {
			await fs.writeFile(tokenFile, "{}", { mode: 0o644 });

			await writeTwitterTokens(tokenFile, tokens);

			const { mode } = await fs.stat(tokenFile);
			assert.strictEqual(mode & 0o777, 0o600);
		});
	}
});
