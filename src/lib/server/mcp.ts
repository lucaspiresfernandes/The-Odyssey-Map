// A campaign as an AI can work on it: an endpoint that speaks the Model
// Context Protocol, so that whatever speaks it too (Claude, and most other
// assistants) can read the campaign's maps and help the GM shape them.
//
// This is the protocol and nothing else: the messages a client sends, and
// what each is answered with. What an AI can do once it is let in is the
// list of tools in ./mcp-tools.ts.
//
// The protocol is JSON-RPC 2.0 over one address that takes a POST: the
// "streamable HTTP" transport, of which this is the plainest kind. Every
// request is answered at once, as JSON, and nothing is kept between one
// request and the next: no session, and no stream for the server to speak
// first on. The address is src/routes/mcp, which says who is asking.

import type { Campaign } from './campaigns';
import type { Db } from './db';
import { TOOLS, INSTRUCTIONS } from './mcp-tools';
import { ActionError, type Actor } from './world';
import type { Command, StoredEvent } from '../shared/types';

/**
 * The versions of the protocol this answers to, newest first. They differ
 * in things that are not used here, so one answer does for all of them.
 */
export const MCP_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

/** The campaign an AI was let into, and how it reaches it. */
export interface McpTable {
	db: Db;
	campaign: Campaign;
	/** Who the AI acts as: the GM of the campaign. */
	actor: Actor;
	/** Carries a command out, tells the table, and returns the events it made. */
	perform(command: Command): Promise<StoredEvent[]>;
	/** Says what date it is in the world, tells the table, and returns the date as it was kept. */
	setDate(date: string): Promise<string>;
}

/** One piece of what a tool answers with: words, or a picture. */
export type Content =
	| { type: 'text'; text: string }
	| { type: 'image'; data: string; mimeType: string };

// ----------------------------------------------------------------- schemas

/**
 * What a tool takes, written as the part of JSON Schema that is used here.
 * A client reads it to know what to send, and `faultIn` holds what arrives
 * to it.
 */
export interface Schema {
	type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
	description?: string;
	/** Null is taken as well: for a value that can be cleared. */
	nullable?: boolean;
	enum?: readonly string[];
	minimum?: number;
	maximum?: number;
	maxLength?: number;
	items?: Schema;
	minItems?: number;
	maxItems?: number;
	properties?: Record<string, Schema>;
	required?: readonly string[];
}

/** A schema as a client is sent it: `nullable` is ours, and JSON Schema says it with a second type. */
function published(schema: Schema): Record<string, unknown> {
	const { nullable, type, items, properties, ...rest } = schema;
	return {
		type: nullable ? [type, 'null'] : type,
		...rest,
		...(items ? { items: published(items) } : {}),
		...(properties
			? {
					properties: Object.fromEntries(
						Object.entries(properties).map(([name, each]) => [name, published(each)])
					),
					additionalProperties: false
				}
			: {})
	};
}

/**
 * What is wrong with a value, said so that whoever sent it can put it
 * right, or null when it is what its schema asks for. `name` is what the
 * value is called in what is said.
 */
export function faultIn(value: unknown, schema: Schema, name = 'The arguments'): string | null {
	if (value === null && schema.nullable) return null;
	switch (schema.type) {
		case 'string':
			if (typeof value !== 'string') return `${name} must be a string.`;
			if (schema.enum && !schema.enum.includes(value)) {
				return `${name} must be one of: ${schema.enum.join(', ')}.`;
			}
			if (schema.maxLength !== undefined && value.length > schema.maxLength) {
				return `${name} is too long: ${schema.maxLength} characters at most.`;
			}
			return null;
		case 'number':
		case 'integer':
			if (typeof value !== 'number' || !Number.isFinite(value)) return `${name} must be a number.`;
			if (schema.type === 'integer' && !Number.isInteger(value)) {
				return `${name} must be a whole number.`;
			}
			if (schema.minimum !== undefined && value < schema.minimum) {
				return `${name} must be at least ${schema.minimum}.`;
			}
			if (schema.maximum !== undefined && value > schema.maximum) {
				return `${name} must be at most ${schema.maximum}.`;
			}
			return null;
		case 'boolean':
			return typeof value === 'boolean' ? null : `${name} must be true or false.`;
		case 'array': {
			if (!Array.isArray(value)) return `${name} must be a list.`;
			if (schema.minItems !== undefined && value.length < schema.minItems) {
				return `${name} must have at least ${schema.minItems} in it.`;
			}
			if (schema.maxItems !== undefined && value.length > schema.maxItems) {
				return `${name} must have at most ${schema.maxItems} in it.`;
			}
			for (const [i, each] of value.entries()) {
				const fault = schema.items ? faultIn(each, schema.items, `${name}[${i}]`) : null;
				if (fault) return fault;
			}
			return null;
		}
		case 'object': {
			if (typeof value !== 'object' || value === null || Array.isArray(value)) {
				return `${name} must be an object.`;
			}
			const given = value as Record<string, unknown>;
			const known = schema.properties ?? {};
			for (const key of schema.required ?? []) {
				if (given[key] === undefined) return `\`${key}\` is missing.`;
			}
			for (const [key, each] of Object.entries(given)) {
				// A name that is not known is said, with the ones that are: a
				// marker's `name` is its `title`, and silence would not say so.
				if (!(key in known)) {
					return `There is no \`${key}\` to give here. What can be given: ${Object.keys(known).join(', ') || 'nothing'}.`;
				}
				if (each === undefined) continue;
				const fault = faultIn(each, known[key], `\`${key}\``);
				if (fault) return fault;
			}
			return null;
		}
	}
}

// ------------------------------------------------------------------- tools

/** One thing an AI can do in a campaign. */
export interface Tool {
	name: string;
	/** What a person is shown it as. */
	title: string;
	/** What an AI reads to know when to use it, and how. */
	description: string;
	/** What it takes: an object, always. */
	input: Schema;
	/**
	 * What it does to the campaign, for a client that asks its person before
	 * some of them: it only `reads`, it `adds` something new, or it `changes`
	 * what is there.
	 */
	does: 'reads' | 'adds' | 'changes';
	run(table: McpTable, args: never): Promise<Content[]>;
}

function describe(tool: Tool) {
	return {
		name: tool.name,
		title: tool.title,
		description: tool.description,
		inputSchema: published(tool.input),
		annotations: {
			title: tool.title,
			readOnlyHint: tool.does === 'reads',
			destructiveHint: tool.does === 'changes',
			// Nothing here reaches beyond the campaign.
			openWorldHint: false
		}
	};
}

/** What calling a tool is answered with: what it said, or as an error, why it was refused. */
async function call(table: McpTable, params: unknown): Promise<{ content: Content[]; isError?: true } | null> {
	const { name, arguments: args = {} } = (params ?? {}) as { name?: unknown; arguments?: unknown };
	const tool = TOOLS.find((each) => each.name === name);
	if (!tool) return null;
	const refused = (why: string) => ({ content: [{ type: 'text' as const, text: why }], isError: true as const });
	const fault = faultIn(args, tool.input);
	if (fault) return refused(fault);
	try {
		return { content: await tool.run(table, args as never) };
	} catch (err) {
		// A refusal is said to the AI as it would be to the GM: it is theirs
		// to put right. Anything else is ours, and is thrown on.
		if (err instanceof ActionError) return refused(err.message);
		throw err;
	}
}

// ---------------------------------------------------------------- protocol

type Id = string | number | null;

export interface McpAnswer {
	jsonrpc: '2.0';
	id: Id;
	result?: unknown;
	error?: { code: number; message: string };
}

const result = (id: Id, value: unknown): McpAnswer => ({ jsonrpc: '2.0', id, result: value });

/** The refusal of a message itself, in the numbers JSON-RPC has for them. */
export const mcpError = (id: Id, code: number, message: string): McpAnswer => ({
	jsonrpc: '2.0',
	id,
	error: { code, message }
});

async function answerOne(table: McpTable, message: unknown): Promise<McpAnswer | null> {
	if (typeof message !== 'object' || message === null || Array.isArray(message)) {
		return mcpError(null, -32600, 'Invalid request.');
	}
	const { jsonrpc, id, method, params } = message as Record<string, unknown>;
	if (jsonrpc !== '2.0') return mcpError(null, -32600, 'Invalid request.');
	// A client's answer to something of ours: we ask nothing, so there is none to wait for.
	if (typeof method !== 'string') {
		return 'result' in message || 'error' in message ? null : mcpError(null, -32600, 'Invalid request.');
	}
	// With no id it is a notice, like the one that a client is ready: nothing answers those.
	if (id === undefined) return null;
	if (typeof id !== 'string' && typeof id !== 'number') return mcpError(null, -32600, 'Invalid request.');

	switch (method) {
		case 'initialize': {
			const asked = (params as { protocolVersion?: unknown } | undefined)?.protocolVersion;
			return result(id, {
				// The version the client speaks, when it is one of ours. Otherwise
				// our newest, and the client says whether it can do with that.
				protocolVersion: MCP_VERSIONS.includes(asked as string) ? asked : MCP_VERSIONS[0],
				capabilities: { tools: {} },
				serverInfo: { name: 'the-odyssey-map', title: 'The Odyssey Map', version: '1.0.0' },
				instructions: INSTRUCTIONS(table.campaign.name)
			});
		}
		case 'ping':
			return result(id, {});
		case 'tools/list':
			return result(id, { tools: TOOLS.map(describe) });
		case 'tools/call': {
			try {
				const answer = await call(table, params);
				return answer ? result(id, answer) : mcpError(id, -32602, 'There is no such tool.');
			} catch (err) {
				console.error('A tool failed for an AI:', err);
				return mcpError(id, -32603, 'Something went wrong on the server.');
			}
		}
		default:
			return mcpError(id, -32601, `There is no method \`${method}\` here.`);
	}
}

/**
 * Answers what a client posted: one message, or in the older versions of
 * the protocol several at once. Null when nothing in it wanted an answer.
 */
export async function answerMcp(
	table: McpTable,
	body: unknown
): Promise<McpAnswer | McpAnswer[] | null> {
	if (!Array.isArray(body)) return answerOne(table, body);
	if (body.length === 0) return mcpError(null, -32600, 'Invalid request.');
	const answers: McpAnswer[] = [];
	// One after the other: what a message changes, the next one finds changed.
	for (const message of body) {
		const answer = await answerOne(table, message);
		if (answer) answers.push(answer);
	}
	return answers.length ? answers : null;
}
