#!/usr/bin/env node
/**
 * @fileoverview A CLI for tooting out updates.
 * @author Nicholas C. Zakas
 */

//-----------------------------------------------------------------------------
// Imports
//-----------------------------------------------------------------------------

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { Env } from "@humanwhocodes/env";
import {
	Client,
	TwitterStrategy,
	MastodonStrategy,
	BlueskyStrategy,
	LinkedInStrategy,
	DiscordStrategy,
	DiscordWebhookStrategy,
	DevtoStrategy,
	TelegramStrategy,
	SlackStrategy,
	NostrStrategy,
} from "./index.js";
import { CrosspostMcpServer } from "./mcp-server.js";
import { downloadImage } from "./util/download-image.js";
import { authorizeTwitter } from "./util/twitter-auth.js";
import {
	readTwitterTokens,
	writeTwitterTokens,
} from "./util/twitter-token-file.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

//-----------------------------------------------------------------------------
// Type Definitions
//-----------------------------------------------------------------------------

/** @typedef {import("./client.js").SuccessResponse} SuccessResponse */
/** @typedef {import("./client.js").Strategy} Strategy */

//-----------------------------------------------------------------------------
// Helpers
//-----------------------------------------------------------------------------

/**
 * Determines if a response is successful.
 * @param {any} response The response to check.
 * @returns {response is SuccessResponse} True if the response is successful, false if not.
 */
function isSuccessResponse(response) {
	return response.ok;
}

//-----------------------------------------------------------------------------
// Parse CLI Arguments
//-----------------------------------------------------------------------------

// appease TypeScript
const booleanType = /** @type {const} */ ("boolean");
const stringType = /** @type {const} */ ("string");

const options = {
	twitter: { type: booleanType, short: "t" },
	mastodon: { type: booleanType, short: "m" },
	bluesky: { type: booleanType, short: "b" },
	linkedin: { type: booleanType, short: "l" },
	discord: { type: booleanType, short: "d" },
	"discord-webhook": { type: booleanType },
	devto: { type: booleanType },
	telegram: { type: booleanType },
	slack: { type: booleanType, short: "s" },
	nostr: { type: booleanType, short: "n" },
	mcp: { type: booleanType },
	file: { type: stringType },
	image: { type: stringType },
	"image-url": { type: stringType },
	"image-alt": { type: stringType },
	"twitter-auth": { type: booleanType },
	"twitter-refresh": { type: booleanType },
	"twitter-token-file": { type: stringType },
	"twitter-redirect-uri": { type: stringType },
	help: { type: booleanType, short: "h" },
	version: { type: booleanType, short: "v" },
};

const { values: flags, positionals } = parseArgs({
	options,
	allowPositionals: true,
});

if (flags.version) {
	const packagePath = new URL("../package.json", import.meta.url);
	const packageJson = JSON.parse(fs.readFileSync(packagePath, "utf8"));
	console.log(packageJson.version);
	process.exit(0);
}

if (flags.mcp && flags.file) {
	console.error("Error: --file cannot be used with --mcp");
	process.exit(1);
}

if (flags.image && flags["image-url"]) {
	console.error("Error: --image and --image-url cannot be used together.");
	process.exit(1);
}

if (flags["twitter-auth"] && flags["twitter-refresh"]) {
	console.error(
		"Error: --twitter-auth and --twitter-refresh cannot be used together.",
	);
	process.exit(1);
}

if (
	(flags["twitter-auth"] || flags["twitter-refresh"]) &&
	(flags.mcp ||
		flags.file ||
		flags.image ||
		flags["image-url"] ||
		positionals.length > 0)
) {
	console.error(
		"Error: --twitter-auth and --twitter-refresh cannot be used with --mcp or a message.",
	);
	process.exit(1);
}

if (
	flags.help ||
	(!flags.mcp &&
		!flags["twitter-auth"] &&
		!flags["twitter-refresh"] &&
		positionals.length === 0 &&
		!flags.file) ||
	(!flags.twitter &&
		!flags.mastodon &&
		!flags.bluesky &&
		!flags.linkedin &&
		!flags.discord &&
		!flags["discord-webhook"] &&
		!flags.devto &&
		!flags.telegram &&
		!flags.slack &&
		!flags.nostr &&
		!flags.mcp &&
		!flags["twitter-auth"] &&
		!flags["twitter-refresh"])
) {
	console.log('Usage: crosspost [options] ["Message to post."]');
	console.log("--twitter, -t	Post to Twitter.");
	console.log("--mastodon, -m	Post to Mastodon.");
	console.log("--bluesky, -b	Post to Bluesky.");
	console.log("--linkedin, -l	Post to LinkedIn.");
	console.log("--discord, -d	Post to Discord via bot.");
	console.log("--discord-webhook	Post to Discord via webhook.");
	console.log("--devto		Post to Dev.to.");
	console.log("--telegram	Post to Telegram.");
	console.log("--slack, -s	Post to Slack.");
	console.log("--nostr, -n	Post to Nostr.");
	console.log("--mcp		Start MCP server.");
	console.log("--file		The file to read the message from.");
	console.log("--image		The image file to upload with the message.");
	console.log("--image-url	The URL of an image to upload with the message.");
	console.log("--image-alt	Alt text for the image (default: filename).");
	console.log(
		"--twitter-auth	Authorize Twitter with OAuth 2.0 and save the tokens.",
	);
	console.log(
		"--twitter-refresh	Refresh the saved Twitter OAuth 2.0 tokens without posting.",
	);
	console.log(
		"--twitter-token-file	The file to store Twitter OAuth 2.0 tokens in.",
	);
	console.log(
		"--twitter-redirect-uri	The callback URL for --twitter-auth (default: http://127.0.0.1:8787/callback).",
	);
	console.log("--help, -h	Show this message.");
	console.log("--version, -v	Show version number.");
	process.exit(1);
}

//-----------------------------------------------------------------------------
// Load environment variables
//-----------------------------------------------------------------------------

// load environment variables from .env file if present
if (process.env.CROSSPOST_DOTENV) {
	const filePath =
		process.env.CROSSPOST_DOTENV === "1"
			? ".env"
			: process.env.CROSSPOST_DOTENV;
	try {
		process.loadEnvFile(filePath);
	} catch (err) {
		// Ignore if file doesn't exist, similar to dotenv behavior
		const error = /** @type {NodeJS.ErrnoException} */ (err);
		if (error.code !== "ENOENT") {
			throw error;
		}
	}
}

const env = new Env();

//-----------------------------------------------------------------------------
// Authorize Twitter
//-----------------------------------------------------------------------------

if (flags["twitter-auth"]) {
	const tokenFile =
		flags["twitter-token-file"] || env.get("TWITTER_TOKEN_FILE");

	if (!tokenFile) {
		console.error(
			"Error: --twitter-auth requires --twitter-token-file or TWITTER_TOKEN_FILE.",
		);
		process.exit(1);
	}

	try {
		const tokens = await authorizeTwitter({
			clientId: env.require("TWITTER_CLIENT_ID"),
			clientSecret: env.get("TWITTER_CLIENT_SECRET") || undefined,
			redirectUri: flags["twitter-redirect-uri"],
			onAuthorizationUrl: url =>
				console.error(
					`Open this URL in your browser to authorize Twitter:\n${url}`,
				),
		});

		await writeTwitterTokens(tokenFile, tokens);
	} catch (error) {
		const authError = /** @type {Error} */ (error);
		console.error(`Error authorizing Twitter: ${authError.message}`);
		process.exit(1);
	}

	console.log(`Twitter tokens saved to ${tokenFile}.`);
	process.exit(0);
}

//-----------------------------------------------------------------------------
// Determine which strategies to use
//-----------------------------------------------------------------------------

/** @type {Array<Strategy>} */
const strategies = [];

if (flags.twitter || flags["twitter-refresh"]) {
	const tokenFile =
		flags["twitter-token-file"] || env.get("TWITTER_TOKEN_FILE");
	const accessToken = env.get("TWITTER_ACCESS_TOKEN");
	const refreshToken = env.get("TWITTER_REFRESH_TOKEN");
	const clientId = env.get("TWITTER_CLIENT_ID");
	const clientSecret = env.get("TWITTER_CLIENT_SECRET");
	const usesOAuth1 = [
		"TWITTER_API_CONSUMER_KEY",
		"TWITTER_API_CONSUMER_SECRET",
		"TWITTER_ACCESS_TOKEN_KEY",
		"TWITTER_ACCESS_TOKEN_SECRET",
	].some(key => env.get(key));

	if (
		usesOAuth1 &&
		(tokenFile || accessToken || refreshToken || clientId || clientSecret)
	) {
		console.error(
			"Error: Cannot combine Twitter OAuth 1.0a and OAuth 2.0 credentials.",
		);
		process.exit(1);
	}

	if (
		accessToken &&
		(tokenFile || refreshToken || clientId || clientSecret)
	) {
		console.error(
			"Error: TWITTER_ACCESS_TOKEN cannot be used with a Twitter token file, TWITTER_REFRESH_TOKEN, TWITTER_CLIENT_ID, or TWITTER_CLIENT_SECRET.",
		);
		process.exit(1);
	}

	if (
		(refreshToken ||
			clientId ||
			clientSecret ||
			flags["twitter-refresh"]) &&
		!tokenFile
	) {
		console.error(
			"Error: Twitter token refresh requires --twitter-token-file or TWITTER_TOKEN_FILE.",
		);
		process.exit(1);
	}

	/** @type {TwitterStrategy} */
	let twitter;

	if (tokenFile) {
		let tokens;

		try {
			tokens = await readTwitterTokens(tokenFile);
		} catch (error) {
			const fileError = /** @type {Error} */ (error);
			console.error(
				`Error reading Twitter token file: ${fileError.message}`,
			);
			process.exit(1);
		}

		if (!tokens) {
			if (!refreshToken) {
				console.error(
					`Error: Twitter token file not found: ${tokenFile}\nUse --twitter-auth to create it.`,
				);
				process.exit(1);
			}

			// TWITTER_REFRESH_TOKEN is only used until the token file exists
			tokens = { refreshToken };
		}

		// a refresh token works only once, so make sure the new tokens can be
		// saved before refreshing
		try {
			fs.accessSync(path.dirname(tokenFile), fs.constants.W_OK);
		} catch (error) {
			const accessError = /** @type {Error} */ (error);
			console.error(
				`Error: Twitter tokens cannot be saved: ${accessError.message}`,
			);
			process.exit(1);
		}

		twitter = new TwitterStrategy({
			clientId: env.require("TWITTER_CLIENT_ID"),
			clientSecret: clientSecret || undefined,
			...tokens,
			onTokenRefresh: refreshedTokens =>
				writeTwitterTokens(tokenFile, refreshedTokens),
		});
	} else if (accessToken) {
		twitter = new TwitterStrategy({ accessToken });
	} else {
		twitter = new TwitterStrategy({
			apiConsumerKey: env.require("TWITTER_API_CONSUMER_KEY"),
			apiConsumerSecret: env.require("TWITTER_API_CONSUMER_SECRET"),
			accessTokenKey: env.require("TWITTER_ACCESS_TOKEN_KEY"),
			accessTokenSecret: env.require("TWITTER_ACCESS_TOKEN_SECRET"),
		});
	}

	if (flags["twitter-refresh"]) {
		try {
			await twitter.refreshAccessToken();
		} catch (error) {
			const refreshError = /** @type {Error} */ (error);
			console.error(
				`Error refreshing Twitter tokens: ${refreshError.message}`,
			);
			process.exit(1);
		}

		console.log(`Twitter tokens refreshed and saved to ${tokenFile}.`);
		process.exit(0);
	}

	strategies.push(twitter);
}

if (flags.mastodon) {
	strategies.push(
		new MastodonStrategy({
			accessToken: env.require("MASTODON_ACCESS_TOKEN"),
			host: env.require("MASTODON_HOST"),
		}),
	);
}

if (flags.bluesky) {
	strategies.push(
		new BlueskyStrategy({
			identifier: env.require("BLUESKY_IDENTIFIER"),
			password: env.require("BLUESKY_PASSWORD"),
			host: env.require("BLUESKY_HOST"),
		}),
	);
}

if (flags.linkedin) {
	strategies.push(
		new LinkedInStrategy({
			accessToken: env.require("LINKEDIN_ACCESS_TOKEN"),
		}),
	);
}

if (flags.discord) {
	strategies.push(
		new DiscordStrategy({
			botToken: env.require("DISCORD_BOT_TOKEN"),
			channelId: env.require("DISCORD_CHANNEL_ID"),
		}),
	);
}

if (flags["discord-webhook"]) {
	strategies.push(
		new DiscordWebhookStrategy({
			webhookUrl: env.require("DISCORD_WEBHOOK_URL"),
		}),
	);
}

if (flags.devto) {
	strategies.push(
		new DevtoStrategy({
			apiKey: env.require("DEVTO_API_KEY"),
		}),
	);
}

if (flags.telegram) {
	strategies.push(
		new TelegramStrategy({
			botToken: env.require("TELEGRAM_BOT_TOKEN"),
			chatId: env.require("TELEGRAM_CHAT_ID"),
		}),
	);
}

if (flags.slack) {
	strategies.push(
		new SlackStrategy({
			botToken: env.require("SLACK_TOKEN"),
			channel: env.require("SLACK_CHANNEL"),
		}),
	);
}

if (flags.nostr) {
	// Nostr support requires Node.js v22 or later
	const [major] = process.versions.node
		.split(".")
		.map(num => parseInt(num, 10));
	if (major < 22) {
		console.error("Error: Nostr support requires Node.js v22 or later.");
		process.exit(1);
	}

	const relaysList = env.require("NOSTR_RELAYS");
	const relays = relaysList.split(",").map(relay => relay.trim());

	strategies.push(
		new NostrStrategy({
			privateKey: env.require("NOSTR_PRIVATE_KEY"),
			relays,
		}),
	);
}

//-----------------------------------------------------------------------------
// Main
//-----------------------------------------------------------------------------

/** @type {import("./types.js").PostOptions} */
const postOptions = {};

// After strategies are created, start MCP server if requested
if (flags.mcp) {
	const server = new CrosspostMcpServer({ strategies });
	await server.connect(new StdioServerTransport());
	console.error(
		"MCP server started. You can now send messages to it via stdin.",
	);
} else {
	// if an image is specified, read it and add to options
	if (flags.image) {
		try {
			const imageData = fs.readFileSync(flags.image);
			const basename = flags.image.split(/[\\/]/).pop() || flags.image;

			postOptions.images = [
				{
					data: new Uint8Array(imageData),
					alt: flags["image-alt"] || basename,
				},
			];
		} catch (error) {
			const fileError = /** @type {Error} */ (error);
			console.error(`Error reading image file: ${fileError.message}`);
			process.exit(1);
		}
	}

	// if an image URL is specified, download it and add to options
	if (flags["image-url"]) {
		try {
			const { data, url, filename } = await downloadImage(
				flags["image-url"],
			);

			postOptions.images = [
				{
					data,
					url,
					alt: flags["image-alt"] || filename,
				},
			];
		} catch (error) {
			const fetchError = /** @type {Error} */ (error);
			console.error(`Error downloading image: ${fetchError.message}`);
			process.exit(1);
		}
	}

	/*
	 * Command line arguments will escape \n as \\n, which isn't what we want.
	 * Remove the extra escapes so newlines can be entered on the command line.
	 */
	const message = flags.file
		? fs.readFileSync(flags.file, "utf8")
		: positionals[0].replace(/\\n/g, "\n");

	// normal CLI operation
	const client = new Client({ strategies });
	const responses = await client.post(message, postOptions);
	let exitCode = 0;

	responses.forEach((response, index) => {
		if (isSuccessResponse(response)) {
			console.log(`✅ ${strategies[index].name} succeeded.`);
			console.log(response.url ?? response.response);
			console.log("");
		} else {
			exitCode = 1;
			console.log(`❌ ${strategies[index].name} failed.`);
			console.error(response.reason);
			console.log("");
		}
	});

	process.exit(exitCode);
}
