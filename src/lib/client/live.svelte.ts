// The browser's connection to the WebSocket server.
//
// Commands go out over the socket when it is open and over plain HTTP when
// it is not, so the map stays usable while the connection is down. Either
// way, changes come back as events and are handed to whoever subscribed.
//
// The socket also carries what everyone has in hand: a token they are
// dragging, a distance they are measuring. And pings, which point a spot
// out to the table for a moment, and the dice, which the server rolls and
// tells everyone of. Those are only ever live: nothing about them is kept,
// and none of it is sent while offline. Where a mouse is otherwise is never
// sent.

import { getContext, setContext } from 'svelte';
import type { Die, Roll } from '#lib/shared/dice.ts';
import type {
	ClientMessage,
	Command,
	CommandResponse,
	DateResponse,
	Hand,
	HandSpot,
	Knock,
	LiveEvent,
	Ping,
	PingSpot,
	Presence,
	Role,
	TablePicture,
	SeatResponse,
	ServerMessage
} from '#lib/shared/types.ts';

interface Options {
	/** Built lazily: it needs `location`, which only exists in the browser. */
	url: () => string;
	campaignId: string;
	/** Called when the server says hello, with the newest sequence number it has. */
	onHello: (seq: number) => void;
	/** Called when the server says this browser's seat at the table was taken away. */
	onBye: () => void;
}

interface Pending {
	resolve: (undo: number[]) => void;
	reject: (error: Error) => void;
	timer: ReturnType<typeof setTimeout>;
}

const KEY = Symbol('live');

/** The least time between two reports of what this browser has in hand, in milliseconds. */
const HAND_INTERVAL = 50;

/**
 * How long a page can be out of sight, in milliseconds, before its socket is
 * no longer taken at its word: a phone that slept that long may have lost it.
 */
const STALE_AFTER = 5000;

/** How long the server has to say it is there, once it is asked, in milliseconds. */
const ANSWER_WITHIN = 2500;

/** How long a ping stays on the map, in milliseconds. */
export const PING_LASTS = 2600;

/** How long a die that was rolled stays on screen, in milliseconds. */
export const ROLL_LASTS = 9000;

/** How many of them are on screen at once: an older one makes way for a newer. */
const ROLLS_SHOWN = 5;

/** A die that was rolled, while it is on screen. `key` tells one from the next. */
export interface LiveRoll extends Roll {
	key: number;
}

/** A ping while it is on the map. `key` tells one from the next. */
export interface LivePing extends Ping {
	key: number;
}

export class Live {
	status = $state<'connecting' | 'open' | 'offline'>('connecting');
	online = $state<Presence[]>([]);
	/** What everyone else has in hand, on whichever map they are looking at. */
	hands = $state.raw<Hand[]>([]);
	/** The spots being pointed out right now, this browser's own among them. */
	pings = $state.raw<LivePing[]>([]);
	/** The dice rolled in the last few seconds, by anyone in the campaign, the newest last. */
	rolls = $state.raw<LiveRoll[]>([]);
	/** For the GM: who is asking for a seat they sat in before, the first to ask first. */
	knocks = $state.raw<Knock[]>([]);
	/**
	 * The date it is in the world, as the GM wrote it: empty for none, and
	 * null until the server has said. The page was loaded with one to show
	 * until then.
	 */
	date = $state<string | null>(null);
	presentation = $state.raw<TablePicture | null>(null);
	/**
	 * How many times the server has said the gallery changed: a picture was
	 * added, revealed, hidden or taken out. Whoever shows any of the gallery
	 * reads it again when this goes up.
	 */
	gallery = $state(0);

	/**
	 * The last few events received. A page that finishes loading while
	 * events are streaming replays these over its snapshot to catch up.
	 */
	recent: LiveEvent[] = [];

	#options: Options;
	#ws: WebSocket | null = null;
	#listeners = new Set<(event: LiveEvent) => void>();
	/** Who this browser is at the table, once the server has said. */
	#me: { id: string; name: string; role: Role } | null = null;
	#pingKey = 0;
	#rollKey = 0;
	#pending = new Map<number, Pending>();
	#nextId = 1;
	#attempt = 0;
	#retry: ReturnType<typeof setTimeout> | undefined;
	/** Running while the server has been asked whether it is there, and has yet to say. */
	#asked: ReturnType<typeof setTimeout> | undefined;
	#stopped = false;
	/** What this browser has in hand, and what the server was last told about it. */
	#spot: HandSpot | null = null;
	#toldSpot: HandSpot | null = null;
	#toldAt = 0;
	#telling: ReturnType<typeof setTimeout> | undefined;

	constructor(options: Options) {
		this.#options = options;
	}

	connect() {
		if (this.#stopped) return;
		const ws = new WebSocket(this.#options.url());
		this.#ws = ws;

		ws.onmessage = (message) => this.#receive(JSON.parse(message.data) as ServerMessage);
		ws.onclose = () => {
			if (this.#ws !== ws) return;
			this.#heard();
			this.#ws = null;
			this.status = 'offline';
			this.#dropped();
			if (this.#stopped) return;
			const delay = Math.min(15000, 500 * 2 ** this.#attempt++);
			this.#retry = setTimeout(() => this.connect(), delay);
		};
	}

	/** A socket is gone: so is what came over it, and what was waiting on it. */
	#dropped() {
		this.hands = [];
		this.presentation = null;
		for (const [id, pending] of this.#pending) {
			clearTimeout(pending.timer);
			pending.reject(new Error('The connection dropped. Check the map and try again.'));
			this.#pending.delete(id);
		}
	}

	stop() {
		this.#stopped = true;
		clearTimeout(this.#retry);
		clearTimeout(this.#telling);
		this.#heard();
		this.#ws?.close();
	}

	/** The server has said something, or the socket has closed: nothing is being waited on. */
	#heard() {
		clearTimeout(this.#asked);
		this.#asked = undefined;
	}

	/**
	 * The page is in front of someone again, or the network is back: a phone
	 * unlocked, a laptop opened. `away` is how long the page was out of sight,
	 * in milliseconds.
	 *
	 * A connection that was waiting to try again tries now, and not when its
	 * timer comes round. One that was open through a sleep may be dead without
	 * knowing it, and the browser can take a long while to say so. So the
	 * server is asked whether it is there. If it answers, the connection is
	 * good and nothing was missed. If it doesn't, the socket is hung up on
	 * and made anew: the server's hello then says whether anything was
	 * missed, and until it comes commands go over HTTP, as they do offline.
	 */
	wake(away: number) {
		if (this.#stopped) return;
		const ws = this.#ws;
		if (!ws) {
			clearTimeout(this.#retry);
			this.#attempt = 0;
			this.connect();
			return;
		}
		if (away < STALE_AFTER || ws.readyState !== WebSocket.OPEN || this.#asked) return;
		ws.send(JSON.stringify({ t: 'hi' } satisfies ClientMessage));
		this.#asked = setTimeout(() => {
			this.#asked = undefined;
			if (this.#ws !== ws || this.#stopped) return;
			// Not a word: its close is no news once another socket has its place.
			this.#ws = null;
			ws.close();
			this.#dropped();
			this.connect();
		}, ANSWER_WITHIN);
	}

	#receive(message: ServerMessage) {
		// Anything at all from the server says the connection lives.
		this.#heard();
		switch (message.t) {
			case 'hi':
				break;
			case 'hello':
				this.#attempt = 0;
				this.status = 'open';
				this.online = message.online;
				this.hands = message.hands;
				this.knocks = message.knocks ?? [];
				this.date = message.date ?? null;
				this.presentation = message.presentation ?? null;
				this.#me = { ...message.user, role: message.role };
				// A new connection is a new hand to everyone else.
				this.#toldSpot = null;
				this.#tell();
				this.#options.onHello(message.seq);
				break;
			case 'presence':
				this.online = message.online;
				break;
			case 'hand': {
				const { hand } = message;
				const known = this.hands.some((h) => h.id === hand.id);
				this.hands = known
					? this.hands.map((h) => (h.id === hand.id ? hand : h))
					: [...this.hands, hand];
				break;
			}
			case 'hand.left':
				this.hands = this.hands.filter((h) => h.id !== message.id);
				break;
			case 'ping':
				this.#pinged(message.ping);
				break;
			case 'roll':
				this.#rolled(message.roll);
				break;
			case 'knocks':
				this.knocks = message.knocks;
				break;
			case 'date':
				this.date = message.date;
				break;
			case 'gallery':
				this.gallery++;
				break;
			case 'presentation':
				this.presentation = message.picture;
				break;
			case 'bye':
				// The GM has taken this seat away. There is nothing to come back
				// to, so the connection is not tried again.
				this.stop();
				this.#options.onBye();
				break;
			case 'event':
				this.#dispatch(message.event);
				break;
			case 'ack': {
				const pending = this.#pending.get(message.id);
				if (!pending) break;
				this.#pending.delete(message.id);
				clearTimeout(pending.timer);
				if (message.ok) pending.resolve(message.undo);
				else pending.reject(new Error(message.error));
			}
		}
	}

	#dispatch(event: LiveEvent) {
		this.recent.push(event);
		if (this.recent.length > 200) this.recent.shift();
		for (const listener of this.#listeners) listener(event);
	}

	/** Calls `listener` for every event from now on. Returns the unsubscribe function. */
	subscribe(listener: (event: LiveEvent) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	/**
	 * Resolves once the server has applied the command, with the sequence
	 * numbers of the changes it made that can be undone. Rejects with the
	 * server's reason if it refuses.
	 */
	async send(command: Command): Promise<number[]> {
		const ws = this.#ws;
		if (ws && this.status === 'open' && ws.readyState === WebSocket.OPEN) {
			const id = this.#nextId++;
			return new Promise((resolve, reject) => {
				const timer = setTimeout(() => {
					this.#pending.delete(id);
					reject(new Error('The server took too long to answer.'));
				}, 10000);
				this.#pending.set(id, { resolve, reject, timer });
				ws.send(JSON.stringify({ t: 'cmd', id, cmd: command } satisfies ClientMessage));
			});
		}

		let body: CommandResponse;
		try {
			const response = await fetch(`/c/${this.#options.campaignId}/command`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(command)
			});
			body = await response.json();
		} catch {
			throw new Error("Can't reach the server.");
		}
		if (!body.ok) throw new Error(body.error ?? 'Something went wrong.');
		this.receive(body.events ?? []);
		return body.undo ?? [];
	}

	/**
	 * Says what date it is in the world, or with nothing, that there is none:
	 * the GM's to do. Resolves to the date as the server kept it. Rejects
	 * with the server's reason if it refuses.
	 */
	async setDate(date: string): Promise<string> {
		let body: DateResponse;
		try {
			const response = await fetch(`/c/${this.#options.campaignId}/date`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ date })
			});
			body = await response.json();
		} catch {
			throw new Error("Can't reach the server.");
		}
		if (!body.ok) throw new Error(body.error ?? 'Something went wrong.');
		// Here at once, and with the live connection down, at all: everyone
		// else hears of it from the server.
		this.date = body.date ?? date;
		return this.date;
	}

	/**
	 * Answers someone asking for a seat, a new one or the one they sat in
	 * before: lets them in, or doesn't. The GM's to do.
	 * Rejects with the server's reason if it refuses.
	 */
	async answer(knock: Knock, grant: boolean): Promise<void> {
		// Off this screen at once: the server's word on who is left follows.
		this.knocks = this.knocks.filter((each) => each.id !== knock.id);
		let body: SeatResponse;
		try {
			const response = await fetch(`/c/${this.#options.campaignId}/seats`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ id: knock.id, grant })
			});
			body = await response.json();
		} catch {
			throw new Error("Can't reach the server.");
		}
		if (!body.ok) throw new Error(body.error ?? 'Something went wrong.');
	}

	/**
	 * Points a spot out to everyone looking at that map. It shows here at
	 * once, and for the others as soon as the server has passed it on.
	 */
	ping(spot: PingSpot) {
		const ws = this.#ws;
		if (!this.#me || !ws || this.status !== 'open' || ws.readyState !== WebSocket.OPEN) return;
		ws.send(JSON.stringify({ t: 'ping', at: spot } satisfies ClientMessage));
		const { id, name, role } = this.#me;
		this.#pinged({ ...spot, userId: id, name, role });
	}

	/** A ping goes on the map, and comes off again by itself. */
	#pinged(ping: Ping) {
		const key = ++this.#pingKey;
		this.pings = [...this.pings, { ...ping, key }];
		setTimeout(() => {
			this.pings = this.pings.filter((each) => each.key !== key);
		}, PING_LASTS);
	}

	/**
	 * Rolls a die for the whole table to see. The server rolls it, and it
	 * shows here when the server says what it came to, as it does for
	 * everyone else. False when there is no connection to roll it over.
	 */
	roll(sides: Die): boolean {
		const ws = this.#ws;
		if (!ws || this.status !== 'open' || ws.readyState !== WebSocket.OPEN) return false;
		ws.send(JSON.stringify({ t: 'roll', sides } satisfies ClientMessage));
		return true;
	}

	/** A die that was rolled goes on screen, and comes off again by itself. */
	#rolled(roll: Roll) {
		const key = ++this.#rollKey;
		this.rolls = [...this.rolls, { ...roll, key }].slice(-ROLLS_SHOWN);
		setTimeout(() => {
			this.rolls = this.rolls.filter((each) => each.key !== key);
		}, ROLL_LASTS);
	}

	/** Feeds in events that arrived some other way, such as an HTTP response. */
	receive(events: LiveEvent[]) {
		for (const event of events) this.#dispatch(event);
	}

	/**
	 * Says what this browser has in hand on a map, or null once it holds
	 * nothing. Call it as often as that moves: only the latest is sent, and
	 * not more often than every HAND_INTERVAL.
	 */
	hold(spot: HandSpot | null) {
		// Nothing in hand, and nothing said of one: there is nothing to tell.
		if (!spot && !this.#spot && !this.#toldSpot) return;
		this.#spot = spot;
		this.#telling ??= setTimeout(
			() => {
				this.#telling = undefined;
				this.#tell();
			},
			Math.max(0, this.#toldAt + HAND_INTERVAL - Date.now())
		);
	}

	#tell() {
		const ws = this.#ws;
		if (!ws || this.status !== 'open' || ws.readyState !== WebSocket.OPEN) return;
		const spot = this.#spot;
		if (JSON.stringify(spot) === JSON.stringify(this.#toldSpot)) return;
		this.#toldSpot = spot;
		this.#toldAt = Date.now();
		ws.send(JSON.stringify({ t: 'hand', at: spot } satisfies ClientMessage));
	}
}

export function setLive(live: Live) {
	setContext(KEY, live);
}

export function getLive(): Live {
	return getContext<Live>(KEY);
}
