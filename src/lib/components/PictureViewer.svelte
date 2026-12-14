<script lang="ts">
	import { onMount } from 'svelte';
	import { chord, KEY } from '#lib/client/keys.ts';
	import { fit, gesture, maxZoom, movePicture, pictureOffset } from '#lib/client/pictureView.ts';

	interface Props {
		src: string;
		title: string;
		onclose: () => void;
	}

	let { src, title, onclose }: Props = $props();
	let dialog: HTMLDialogElement;
	let frame: HTMLDivElement;
	let picture: HTMLImageElement;
	let width = $state(0);
	let height = $state(0);
	let aspect = $state(0);
	let failed = $state(false);
	let view = $state.raw(fit);

	const w = $derived(Math.min(width, height * aspect));
	const h = $derived(aspect ? w / aspect : 0);
	const x = $derived(pictureOffset(view.x, w * view.k, width));
	const y = $derived(pictureOffset(view.y, h * view.k, height));
	const pointers = new Map<number, { x: number; y: number }>();

	// Let the browser close the dialog and restore focus before we unmount it.
	onMount(() => dialog.showModal());

	function position(e: MouseEvent) {
		const rect = frame.getBoundingClientRect();
		return { x: e.clientX - rect.left - width / 2, y: e.clientY - rect.top - height / 2 };
	}

	function zoom(factor: number, at = { x: 0, y: 0 }) {
		if (aspect) view = movePicture({ x, y, k: view.k }, view.k * factor, at);
	}

	function onwheel(e: WheelEvent) {
		e.preventDefault();
		const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
		zoom(Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.0016)), position(e));
	}

	function drag(e: PointerEvent) {
		if (!pointers.has(e.pointerId)) return;
		const from = gesture([...pointers.values()]);
		pointers.set(e.pointerId, position(e));
		const to = gesture([...pointers.values()]);
		view = movePicture({ x, y, k: view.k }, view.k * (to.distance / from.distance), from, to);
	}

	function onkeydown(e: KeyboardEvent) {
		// Keep map and marker shortcuts behind the dialog, including Escape.
		e.stopPropagation();
		switch (chord(e)) {
			case KEY.zoomIn:
			case '=':
				zoom(1.5);
				break;
			case KEY.zoomOut:
				zoom(1 / 1.5);
				break;
			case KEY.fit:
				view = fit;
				break;
			case 'ArrowLeft':
			case 'ArrowRight':
				view = { ...view, x: x + (e.key === 'ArrowLeft' ? 60 : -60) };
				break;
			case 'ArrowUp':
			case 'ArrowDown':
				view = { ...view, y: y + (e.key === 'ArrowUp' ? 60 : -60) };
				break;
			default:
				return;
		}
		e.preventDefault();
	}
</script>

<dialog
	bind:this={dialog}
	class="m-auto h-[100dvh] max-h-none w-full max-w-none overflow-hidden bg-transparent text-cream backdrop:bg-[#06080cf2]"
	aria-label={title}
	{onkeydown}
	{onclose}
	onclick={(e) => e.target === frame && dialog.close()}
>
	<div class="flex h-full flex-col">
		<header class="flex items-center gap-1.5 px-3 py-2">
			<h2 class="mr-auto truncate text-lg" title={title}>{title}</h2>
			<button
				type="button"
				class="btn w-10 shrink-0 px-0 text-xl"
				aria-label="Zoom out"
				disabled={view.k <= 1}
				onclick={() => zoom(1 / 1.5)}>−</button
			>
			<button
				type="button"
				class="btn min-w-16 px-2 text-sm tabular-nums"
				aria-label="Fit to window"
				title="Fit to window (0)"
				onclick={() => (view = fit)}>{view.k === 1 ? 'Fit' : Math.round(view.k * 100) + '%'}</button
			>
			<button
				type="button"
				class="btn w-10 shrink-0 px-0 text-xl"
				aria-label="Zoom in"
				disabled={!aspect || view.k >= maxZoom}
				onclick={() => zoom(1.5)}>+</button
			>
			<button
				type="button"
				class="btn btn-ghost ml-2 w-10 shrink-0 px-0 text-2xl"
				aria-label="Close picture"
				onclick={() => dialog.close()}>×</button
			>
		</header>
		<div
			bind:this={frame}
			bind:clientWidth={width}
			bind:clientHeight={height}
			class="grid flex-1 touch-none place-items-center overflow-hidden select-none"
			{onwheel}
		>
			{#if !aspect}
				<p class="absolute text-muted" role="status">
					{failed ? 'Could not load the full picture.' : 'Loading picture…'}
				</p>
			{/if}
			<img
				bind:this={picture}
				{src}
				alt={title}
				draggable="false"
				class={['max-w-none', view.k > 1 && 'cursor-grab active:cursor-grabbing']}
				style:width="{w}px"
				style:height="{h}px"
				style:transform="translate({x}px, {y}px) scale({view.k})"
				onload={() => (aspect = picture.naturalWidth / picture.naturalHeight)}
				onerror={() => (failed = true)}
				onpointerdown={(e) => {
					if (e.button !== 0 || pointers.size >= 2) return;
					e.currentTarget.setPointerCapture(e.pointerId);
					pointers.set(e.pointerId, position(e));
				}}
				onpointermove={drag}
				onlostpointercapture={(e) => pointers.delete(e.pointerId)}
			/>
		</div>
	</div>
</dialog>
