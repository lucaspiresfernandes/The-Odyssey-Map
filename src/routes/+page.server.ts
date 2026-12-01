import { fail, redirect } from '@sveltejs/kit';
import { AuthError, registerUser, verifyLogin } from '#lib/server/auth.ts';
import { seated } from '#lib/server/bridge.ts';
import {
	createCampaign,
	deleteCampaign,
	dropAiKey,
	listCampaigns,
	makeAiKey
} from '#lib/server/campaigns.ts';
import { getDb } from '#lib/server/db.ts';
import { endSession, safeNext, startSession } from '#lib/server/session.ts';
import { dropImages } from '#lib/server/tiles.ts';
import { ActionError, ERROR_STATUS } from '#lib/server/world.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	const next = safeNext(url.searchParams.get('next'));
	if (locals.user && next) redirect(303, next);
	return {
		user: locals.user,
		campaigns: locals.user ? listCampaigns(getDb(), locals.user.id) : [],
		next
	};
};

// A small brake on password guessing: a handful of wrong passwords for one
// account from one address, then a wait. Kept in memory, which is enough
// for a single server.
const MAX_FAILURES = 8;
const WINDOW_MS = 10 * 60 * 1000;
const failures = new Map<string, { count: number; until: number }>();

export const actions: Actions = {
	login: async (event) => {
		const form = await event.request.formData();
		const username = form.get('username');
		const name = String(username ?? '');
		const key = `${event.getClientAddress()}|${name.trim().toLowerCase()}`;
		const now = Date.now();
		const record = failures.get(key);
		if (record && record.until < now) failures.delete(key);
		else if (record && record.count >= MAX_FAILURES) {
			return fail(429, {
				form: 'login',
				username: name,
				message: 'Too many wrong passwords. Try again in a few minutes.'
			});
		}

		try {
			startSession(event, await verifyLogin(getDb(), username, form.get('password')));
			failures.delete(key);
		} catch (err) {
			if (err instanceof AuthError) {
				const current = failures.get(key) ?? { count: 0, until: now + WINDOW_MS };
				current.count++;
				failures.set(key, current);
				return fail(400, { form: 'login', username: name, message: err.message });
			}
			throw err;
		}
		redirect(303, safeNext(event.url.searchParams.get('next')) ?? '/');
	},

	register: async (event) => {
		const form = await event.request.formData();
		const username = form.get('username');
		try {
			startSession(event, await registerUser(getDb(), username, form.get('password')));
		} catch (err) {
			if (err instanceof AuthError) {
				return fail(400, { form: 'register', username: String(username ?? ''), message: err.message });
			}
			throw err;
		}
		redirect(303, safeNext(event.url.searchParams.get('next')) ?? '/');
	},

	create: async (event) => {
		const user = event.locals.user;
		if (!user) return fail(401, { form: 'create', username: '', message: 'Log in first.' });
		const form = await event.request.formData();
		let campaign;
		try {
			campaign = createCampaign(getDb(), user, form.get('name'));
		} catch (err) {
			return fail(400, { form: 'create', username: '', message: (err as Error).message });
		}
		redirect(303, `/c/${campaign.id}`);
	},

	/** Deletes a campaign for good, with its pictures. The GM's, and asked about first. */
	delete: async (event) => {
		const user = event.locals.user;
		if (!user) return fail(401, { form: 'delete', username: '', message: 'Log in first.' });
		const form = await event.request.formData();
		let gone;
		try {
			gone = deleteCampaign(getDb(), user, form.get('id'));
		} catch (err) {
			if (!(err instanceof ActionError)) throw err;
			return fail(ERROR_STATUS[err.code], { form: 'delete', username: '', message: err.message });
		}
		// Whoever is at its table is shown out: there is nothing left to look at.
		await seated(
			String(form.get('id')),
			gone.people.map((id) => ({ id, name: null }))
		);
		// Its pictures were nobody else's. One that won't go is left with a warning.
		await dropImages(gone.files);
		return { form: 'delete', username: '', message: '', deleted: gone.name };
	},

	/**
	 * Makes the key an AI is let into a campaign with, as its GM, in place of
	 * any made before. It is told here and never again: only its hash is kept.
	 * See src/routes/mcp.
	 */
	aiKey: async (event) => {
		const user = event.locals.user;
		if (!user) return fail(401, { form: 'ai', username: '', message: 'Log in first.' });
		const id = String((await event.request.formData()).get('id') ?? '');
		try {
			return { form: 'ai', username: '', message: '', id, key: makeAiKey(getDb(), user, id) };
		} catch (err) {
			if (!(err instanceof ActionError)) throw err;
			return fail(ERROR_STATUS[err.code], { form: 'ai', username: '', message: err.message });
		}
	},

	/** Takes that key back: whatever held it is let in no more. */
	aiOff: async (event) => {
		const user = event.locals.user;
		if (!user) return fail(401, { form: 'ai', username: '', message: 'Log in first.' });
		const id = String((await event.request.formData()).get('id') ?? '');
		try {
			dropAiKey(getDb(), user, id);
			return { form: 'ai', username: '', message: '', id, key: null };
		} catch (err) {
			if (!(err instanceof ActionError)) throw err;
			return fail(ERROR_STATUS[err.code], { form: 'ai', username: '', message: err.message });
		}
	},

	logout: async (event) => {
		endSession(event);
		redirect(303, '/');
	}
};
