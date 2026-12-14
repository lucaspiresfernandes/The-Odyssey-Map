<script lang="ts">
	import { imageUrl } from '#lib/shared/types.ts';
	import PictureViewer from './PictureViewer.svelte';

	interface Props {
		campaignId: string;
		file: string;
		title: string;
		compact?: boolean;
		onerror?: () => void;
	}

	let { campaignId, file, title, compact = false, onerror }: Props = $props();
	let expanded = $state(false);
</script>

<button
	type="button"
	class={[
		'group relative cursor-zoom-in bg-night hover:ring-1 hover:ring-accent',
		compact ? 'h-14 w-20 rounded-md border' : 'mb-1 h-44 w-full rounded-lg'
	]}
	aria-label="Expand picture of {title}"
	aria-haspopup="dialog"
	onclick={() => (expanded = true)}
>
	<img
		class="size-full rounded-[inherit] object-contain"
		src={imageUrl(campaignId, file, 'thumb')}
		alt=""
		draggable="false"
		{onerror}
	/>
	<svg
		class="absolute right-1 bottom-1 size-6 rounded-md bg-night/80 p-1 group-hover:text-accent"
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="2"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6" />
	</svg>
</button>

{#if expanded}
	<PictureViewer src={imageUrl(campaignId, file)} {title} onclose={() => (expanded = false)} />
{/if}
