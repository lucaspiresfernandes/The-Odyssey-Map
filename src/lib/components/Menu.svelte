<script lang="ts">
	// A menu: one button, and under it what there is to choose from. The one
	// at the start of the bar over a map, and the kinds of export beside a
	// campaign. It is put away by choosing from it, by a click anywhere else,
	// and by Esc.

	import { ariaKey, keyLabel } from '#lib/client/keys.ts';
	import ToolButton, { type ToolIcon } from './ToolButton.svelte';

	interface Props {
		/** What the button is called: its tooltip, and the name of the list under it. */
		label: string;
		/**
		 * `shortcut` is the key that does the same, shown beside it. Whoever owns
		 * the menu listens for it. One with an `href` is a link, and with
		 * `download` a link to a file to keep.
		 */
		items: {
			label: string;
			shortcut?: string;
			onclick?: () => void;
			href?: string;
			download?: boolean;
		}[];
		icon?: ToolIcon;
		/** The small button of a bar over a map, unless it stands among bigger ones. */
		small?: boolean;
		/** Which edge of the button the list hangs from: the end, for a button at the right edge of the page. */
		align?: 'start' | 'end';
		/** Which side the button's tooltip comes out on. */
		tip?: 'top' | 'bottom-start' | 'bottom-end';
	}

	let {
		label,
		items,
		icon = 'menu',
		small = true,
		align = 'start',
		tip = 'bottom-start'
	}: Props = $props();

	const row =
		'flex cursor-pointer items-center justify-between gap-4 rounded-lg px-2.5 py-1.5 text-left text-sm whitespace-nowrap text-cream no-underline hover:bg-panel-2 focus-visible:bg-panel-2 touch:min-h-11';

	let open = $state(false);
	let root: HTMLElement;
	let list = $state<HTMLElement>();

	const rows = () => [...(list?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];

	// Opened, the first thing in it has the focus, for the arrow keys to go on from.
	$effect(() => {
		if (open) rows()[0]?.focus();
	});

	function close() {
		open = false;
		root.querySelector('button')?.focus();
	}

	function onkeydown(e: KeyboardEvent) {
		if (!open) return;
		if (e.key === 'Escape') {
			// The key is the menu's own: it puts no tool away on the map.
			e.stopPropagation();
			close();
			return;
		}
		const all = rows();
		const at = all.indexOf(document.activeElement as HTMLElement);
		const to = {
			ArrowDown: (at + 1) % all.length,
			ArrowUp: (at - 1 + all.length) % all.length,
			Home: 0,
			End: all.length - 1
		}[e.key];
		if (to === undefined) return;
		e.preventDefault();
		all[to]?.focus();
	}
</script>

<svelte:window
	onpointerdown={(e) => {
		if (open && !root.contains(e.target as Node)) open = false;
	}}
/>

<div
	bind:this={root}
	class="relative flex shrink-0"
	role="presentation"
	{onkeydown}
	onfocusout={(e) => {
		// The focus has gone somewhere else on the page: by Tab, for one.
		if (e.relatedTarget && !root.contains(e.relatedTarget as Node)) open = false;
	}}
>
	<ToolButton
		{small}
		{tip}
		{icon}
		{label}
		popup="menu"
		expanded={open}
		onclick={() => (open = !open)}
	/>
	{#if open}
		<div
			bind:this={list}
			class={[
				'absolute top-[calc(100%+8px)] z-10 grid min-w-48 gap-0.5 rounded-xl border bg-panel p-1 shadow-pop',
				align === 'end' ? 'right-0' : 'left-0'
			]}
			role="menu"
			aria-label={label}
		>
			{#each items as item (item.label)}
				{#if item.href}
					<!-- The link is followed first, and the menu put away behind it. -->
					<a
						class={row}
						role="menuitem"
						href={item.href}
						download={item.download}
						onclick={() => {
							item.onclick?.();
							setTimeout(() => (open = false));
						}}
					>
						{item.label}
					</a>
				{:else}
					<button
						class={row}
						role="menuitem"
						aria-keyshortcuts={item.shortcut ? ariaKey(item.shortcut) : undefined}
						onclick={() => {
							open = false;
							item.onclick?.();
						}}
					>
						{item.label}
						{#if item.shortcut}
							<kbd
								class="rounded border border-[#4a5670] bg-panel-2 px-1 font-sans text-[11px] text-muted touch:hidden"
								>{keyLabel(item.shortcut)}</kbd
							>
						{/if}
					</button>
				{/if}
			{/each}
		</div>
	{/if}
</div>
