<script lang="ts">
	// The bar over a map: the menu, the trail of maps on the way here, and
	// what the GM opens from the top. A table display has none of it.

	import { KEY, ariaKey, keyLabel } from '#lib/client/keys.ts';
	import type { Crumb } from '#lib/shared/types.ts';
	import Menu from './Menu.svelte';
	import ToolButton from './ToolButton.svelte';

	interface Props {
		display: boolean;
		isGm: boolean;
		/** The maps on the way here, the first map of the campaign first. */
		trail: Crumb[];
		mapId: string;
		/** The address of a map of this campaign. */
		mapUrl: (mapId: string) => string;
		/** The live connection is down. */
		offline: boolean;
		onsettings: () => void;
		onseats: () => void;
		onexit: () => void;
		onfind: () => void;
		onatlas: () => void;
		onhelp: () => void;
		ongallery: () => void;
		oninvite: () => void;
	}

	let {
		display,
		isGm,
		trail,
		mapId,
		mapUrl,
		offline,
		onsettings,
		onseats,
		onexit,
		onfind,
		onatlas,
		onhelp,
		ongallery,
		oninvite
	}: Props = $props();

	const crumbLink = 'text-muted no-underline hover:text-accent touch:py-2';
</script>

<header
	hidden={display}
	class="flex min-h-12 items-center gap-3 border-b bg-panel px-3 py-1.5 max-[720px]:flex-wrap"
>
	<!-- The menu and the trail of maps keep to one row, on a narrow screen too. -->
	<div class="flex min-w-0 items-center gap-3">
		<!-- The menu of the bar: what there is to set about the map itself, for
		     the GM, and the way out of the campaign, for everyone. It stands
		     outside the trail of maps, which scrolls sideways and would cut off
		     what hangs under it. -->
		<Menu
			label="Menu"
			items={[
				...(isGm
					? [
							{ label: 'Map Settings', shortcut: KEY.settings, onclick: onsettings },
							{ label: 'Seats', shortcut: KEY.seats, onclick: onseats }
						]
					: []),
				{ label: 'Exit', shortcut: KEY.exit, onclick: onexit }
			]}
		/>
		<nav
			class="flex min-w-0 items-center gap-2 overflow-x-auto font-serif text-[17px] whitespace-nowrap scrollbar-none"
			aria-label="Breadcrumb"
		>
			{#each trail as crumb, i (crumb.id)}
				{#if i > 0}<span class="text-[#5c667a]" aria-hidden="true">›</span>{/if}
				{#if i < trail.length - 1}
					<a class={crumbLink} href={mapUrl(crumb.id)}>{crumb.name}</a>
				{:else}
					<span class="font-semibold" aria-current="page">{crumb.name}</span>
				{/if}
			{/each}
		</nav>
	</div>

	<!-- ml-auto keeps these on the right when a narrow screen wraps them onto a row of their own. -->
	<div class="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
		{#if offline}
			<span class="text-xs text-[#e8b85a]" role="status">Reconnecting…</span>
		{/if}
		<button class="btn btn-sm" onclick={onatlas} aria-haspopup="dialog">
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true" class="size-4 text-accent">
				<path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14" />
			</svg>
			Atlas
		</button>
		<!-- Nothing of the finder is on screen but this, until it is asked for. -->
		<ToolButton
			small
			tip="bottom-end"
			icon="search"
			label="Find a place or a marker"
			shortcut={KEY.find}
			onclick={onfind}
		/>
		<!-- What every key does. Only where there are keys to press. -->
		<span class="flex touch:hidden">
			<ToolButton
				small
				tip="bottom-end"
				icon="keys"
				label="Keyboard shortcuts"
				shortcut={KEY.help}
				onclick={onhelp}
			/>
		</span>

		{#if isGm}
			<!-- The players' view of this map in a window of its own, to put on a
			     screen the table can see. It opens in the one window however
			     often it is asked for. -->
			<a
				class="btn btn-sm no-underline"
				href="{mapUrl(mapId)}?display"
				target="odyssey-display"
				aria-keyshortcuts={ariaKey(KEY.display)}
				title="Opens what the players see in a window of its own, for a TV or a second screen ({keyLabel(
					KEY.display
				)})"
				>Display</a
			>
			<!-- The campaign's pictures, to stock ahead of the maps and tokens that will use them. -->
			<button
				class="btn btn-sm"
				aria-keyshortcuts={ariaKey(KEY.gallery)}
				title="The campaign's pictures, for its maps and tokens ({keyLabel(KEY.gallery)})"
				onclick={ongallery}>Gallery</button
			>
			<button
				class="btn btn-sm"
				aria-keyshortcuts={ariaKey(KEY.invite)}
				title="A code for players to scan, and the link to send them ({keyLabel(KEY.invite)})"
				onclick={oninvite}>Invite</button
			>
		{/if}
	</div>
</header>
