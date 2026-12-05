/**
 * @fileoverview Utilities for storing Twitter OAuth 2.0 tokens in a file.
 */

//-----------------------------------------------------------------------------
// Imports
//-----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";

//-----------------------------------------------------------------------------
// Type Definitions
//-----------------------------------------------------------------------------

/** @typedef {import("../strategies/twitter.js").TwitterOAuth2Tokens} TwitterOAuth2Tokens */

//-----------------------------------------------------------------------------
// Exports
//-----------------------------------------------------------------------------

/**
 * Reads Twitter OAuth 2.0 tokens from a file.
 * @param {string} filePath The path to the token file.
 * @returns {Promise<TwitterOAuth2Tokens|undefined>} The tokens, or undefined if the file doesn't exist.
 * @throws {Error} If the file doesn't contain valid tokens.
 */
export async function readTwitterTokens(filePath) {
	/** @type {string} */
	let text;

	try {
		text = await fs.readFile(filePath, "utf8");
	} catch (error) {
		if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") {
			return undefined;
		}

		throw error;
	}

	/** @type {Partial<TwitterOAuth2Tokens>|null} */
	let tokens;

	try {
		tokens = JSON.parse(text);
	} catch {
		// the parse error can contain part of a token, so don't include it
		throw new Error(`Twitter token file isn't valid JSON: ${filePath}`);
	}

	if (
		typeof tokens?.accessToken !== "string" ||
		typeof tokens.refreshToken !== "string" ||
		typeof tokens.expiresAt !== "number"
	) {
		throw new Error(
			`Twitter token file must contain accessToken, refreshToken, and expiresAt: ${filePath}`,
		);
	}

	return {
		accessToken: tokens.accessToken,
		refreshToken: tokens.refreshToken,
		expiresAt: tokens.expiresAt,
	};
}

/**
 * Writes Twitter OAuth 2.0 tokens to a file that only the current user can
 * read. The file is replaced in one step so it's never left half-written.
 * @param {string} filePath The path to the token file.
 * @param {TwitterOAuth2Tokens} tokens The tokens to write.
 * @returns {Promise<void>}
 */
export async function writeTwitterTokens(
	filePath,
	{ accessToken, refreshToken, expiresAt },
) {
	const tempFilePath = `${filePath}.${randomUUID()}.tmp`;

	try {
		// "wx" fails if the file exists, so this never writes to another file or a link
		await fs.writeFile(
			tempFilePath,
			`${JSON.stringify({ accessToken, refreshToken, expiresAt })}\n`,
			{ flag: "wx", mode: 0o600 },
		);
		await fs.rename(tempFilePath, filePath);
	} catch (error) {
		// don't remove a file that already existed because it isn't ours
		if (/** @type {NodeJS.ErrnoException} */ (error).code !== "EEXIST") {
			await fs.rm(tempFilePath, { force: true });
		}

		throw error;
	}
}
