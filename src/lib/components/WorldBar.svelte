<script lang="ts" module>
	// The bar under a world map: the filter, with a note for a player, and for
	// the GM a world marker and a region. While a marker is being put down or a
	// region drawn, all there is to do here is to give it up, and for a region,
	// to say how it is drawn.

	import { KEY, REGION_KEYS } from '#lib/client/keys.ts';
	import type { RegionShape } from '#lib/client/tools/outline.ts';
	import ToolButton, { type ToolIcon } from './ToolButton.svelte';

	/** The ways a region is drawn, in the order the bar and their keys have them. */
	export const REGION_SHAPES: { shape: RegionShape; icon: ToolIcon; label: string; hint: string }[] =
		[
			{ shape: 'corners', icon: 'region', label: 'Corner by corner', hint: 'A click for each' },
			{ shape: 'box', icon: 'box', label: 'A box', hint: 'Dragged out · Shift keeps it square' },
			{ shape: 'circle', icon: 'circle', label: 'A circle', hint: 'Dragged out from its middle' }
		];
</script>

<script lang="ts">
	interface Props {
		/** A marker is being put down, or a region drawn. */
		busy: boolean;
		/** It is a region, and this is how it is being drawn. */
		drawing: boolean;
		regionShape: RegionShape;
		putAway: () => void;
		isGm: boolean;
		onnote: () => void;
		onmarker: () => void;
		/** What the filter is keeping off the map, in a few words. */
		filterHint: string | undefined;
		/** Something is filtered out. */
		filtered: boolean;
		filterOpen: boolean;
		startRegion: () => void;
	}

	let {
		busy,
		drawing,
		regionShape = $bindable(),
		putAway,
		isGm,
		onnote,
		onmarker,
		filterHint,
		filtered,
		filterOpen = $bindable(),
		startRegion
	}: Props = $props();

	/** A bar that floats over the map. */
	const floating = 'rounded-xl border bg-panel/94 shadow-pop';
</script>

<div
	class="pointer-events-auto flex max-w-[calc(100%-120px)] flex-wrap items-center justify-center gap-1.5 p-1.5 max-[720px]:max-w-[calc(100%-24px)] {floating}"
	role="toolbar"
	aria-label="Map tools"
>
	{#if busy}
		<!-- A marker being put down or a region being drawn: all there
		     is to do here is to give it up, and for a region, to say how
		     it is drawn. The ruler, the pointing tool and the fog are in
		     the corner, and leave the bar as it is. -->
		{#if drawing}
			{#each REGION_SHAPES as each, i (each.shape)}
				<ToolButton
					icon={each.icon}
					label={each.label}
					hint={each.hint}
					shortcut={REGION_KEYS[i]}
					active={regionShape === each.shape}
					onclick={() => (regionShape = each.shape)}
				/>
			{/each}
			<span class="w-px self-stretch bg-line"></span>
		{/if}
		<button class="btn" onclick={putAway}>Cancel</button>
	{:else}
		<!-- The tools for the map: icons, each with a tooltip that names
		     it. A player's note keeps its words. What is done with a
		     region floats over the one selected, not here. -->
		{#if !isGm}
			<!-- Notes are the players' to add. The GM has world markers. -->
			<ToolButton icon="note" label="Add note" shortcut={KEY.note} named onclick={onnote} />
		{/if}
		<!-- Lit while some type is filtered out, so markers that don't
		     show are never a mystery. -->
		<ToolButton
			icon="filter"
			label="Filter markers and regions"
			hint={filterHint}
			shortcut={KEY.filter}
			active={filtered}
			expanded={filterOpen}
			onclick={() => (filterOpen = !filterOpen)}
		/>
		{#if isGm}
			<span class="w-px self-stretch bg-line"></span>
			<ToolButton
				icon="marker"
				label="Add a world marker"
				shortcut={KEY.marker}
				onclick={onmarker}
			/>
			<ToolButton
				icon="region"
				label="Draw a region"
				shortcut={KEY.region}
				onclick={startRegion}
			/>
		{/if}
	{/if}
</div>
