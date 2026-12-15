<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { getLive } from '#lib/client/live.svelte.ts';
	import { imageUrl, LIMITS, markerType, type AtlasEntry, type CommandOf } from '#lib/shared/types.ts';
	import Gallery from './Gallery.svelte';
	import MarkerGlyph from './MarkerGlyph.svelte';
	import MarkerPicture from './MarkerPicture.svelte';
	import Modal from './Modal.svelte';
	import PictureViewer from './PictureViewer.svelte';

	interface Props {
		campaignId: string;
		isGm: boolean;
		here: string;
		initial: string;
		mapUrl: (id: string) => string;
		presenting: boolean;
		presentationError: string;
		onshow: (id: string | null) => void;
		onsave: (command: CommandOf<'region.update'>) => Promise<boolean>;
		onclose: () => void;
	}
	let {
		campaignId,
		isGm,
		here,
		initial,
		mapUrl,
		presenting,
		presentationError,
		onshow,
		onsave,
		onclose,
	}: Props = $props();
	const live = getLive();
	let dialog: HTMLDialogElement;
	let entries = $state.raw<AtlasEntry[]>([]);
	let selected = $state(untrack(() => initial));
	let loaded = $state(false);
	let failed = $state(false);
	let revision = $state(0);
	let saving = $state(false);
	let saveError = $state('');
	let editing = $state<{ image: string | null; description: string } | null>(null);
	let picking = $state(false);
	let expanded = $state(false);
	let failedImage = $state<string | null>(null);
	let placeId = $state('');
	const entry = $derived(entries.find((item) => item.id === selected));
	const place = $derived(entry?.places.find((item) => item.id === placeId));

	onMount(() => {
		dialog.showModal();
		return live.subscribe(({ patch }) => {
			if (/^(region|marker|map)\./.test(patch.t)) revision++;
		});
	});

	// Re-read through the viewer's permissions after edits, fog changes and reconnects.
	$effect(() => {
		void live.status;
		void revision;
		const controller = new AbortController();
		const signal = controller.signal;
		const query = initial && !isGm ? `?region=${encodeURIComponent(initial)}` : '';
		fetch(`/c/${campaignId}/atlas${query}`, { signal })
			.then(async (response) => {
				if (!response.ok) throw new Error();
				const result: AtlasEntry[] = await response.json();
				if (signal.aborted) return;
				entries = result;
				if (!entry) {
					// A region hidden while the player was opening it must not
					// silently send them to an unrelated landscape.
					if (initial && selected === initial && !isGm) {
						onclose();
						return;
					}
					choose(
						result.find((item) => item.targetMapId === here) ??
							result.find((item) => item.mapId === here && item.image) ??
							result.find((item) => item.mapId === here) ??
							result[0],
					);
				}
				failed = false;
				loaded = true;
			})
			.catch(() => {
				if (signal.aborted) return;
				entries = [];
				failed = true;
			});
		return () => controller.abort();
	});

	function choose(next?: AtlasEntry) {
		selected = next?.id ?? '';
		failedImage = null;
		placeId = '';
		expanded = false;
		editing = null;
		picking = false;
		saveError = '';
		dialog.scrollTop = 0;
	}

	function step(by: number) {
		const i = entries.findIndex((item) => item.id === selected);
		choose(entries[(i + by + entries.length) % entries.length]);
	}

	async function save(
		changes: Pick<CommandOf<'region.update'>, 'image' | 'description' | 'imageRevealed'>,
	) {
		if (!entry || saving) return;
		saving = true;
		saveError = '';
		const saved = await onsave({ t: 'region.update', id: entry.id, ...changes });
		saving = false;
		if (saved) {
			editing = null;
			revision++;
		} else saveError = 'Could not save the Atlas entry. Check the picture and try again.';
	}
</script>

<dialog
	bind:this={dialog}
	aria-label="Atlas"
	class="m-auto max-h-[94dvh] w-[min(960px,96vw)] max-w-none overflow-y-auto rounded-2xl border bg-panel text-cream shadow-pop backdrop:bg-night/85"
	oncancel={(event) => {
		event.preventDefault();
		onclose();
	}}
	onclick={(event) => event.target === dialog && onclose()}
>
	<div>
		<header class="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-panel px-4 py-3">
			<h2 class="mr-auto flex items-center gap-2 text-2xl">Atlas</h2>
			{#if entries.length > 1}
				<nav
					class="flex min-w-0 items-center gap-1 max-sm:order-last max-sm:w-full"
					aria-label="Browse regions"
				>
					<button
						class="btn btn-ghost px-3 text-xl"
						aria-label="Previous region"
						onclick={() => step(-1)}
					>
						‹
					</button>
					<select
						class="input min-w-0 text-sm sm:max-w-72"
						aria-label="Region"
						value={selected}
						onchange={(event) =>
							choose(entries.find((item) => item.id === event.currentTarget.value))}
					>
						{#each entries as item (item.id)}
							<option value={item.id}>
								{item.name}{item.path.length > 1 ? ' · ' + item.path.slice(1).join(' › ') : ''}
							</option>
						{/each}
					</select>
					<button
						class="btn btn-ghost px-3 text-xl"
						aria-label="Next region"
						onclick={() => step(1)}
					>
						›
					</button>
				</nav>
			{/if}
			<button class="btn btn-ghost" onclick={onclose}>Back to map</button>
		</header>
		{#if isGm && live.presentation}
			<div class="flex items-center justify-between gap-2 bg-night px-4 py-2 text-sm">
				<span class="truncate text-accent" role="status">
					Showing {live.presentation.name} to the table
				</span>
				<button class="btn btn-sm" disabled={presenting} onclick={() => onshow(null)}>
					Stop showing
				</button>
			</div>
		{/if}
		{#if failed}
			<div class="p-6" role="alert">
				Could not load the Atlas. <button class="btn" onclick={() => revision++}>Try again</button>
			</div>
		{:else if !loaded}
			<p class="p-6 text-muted" role="status">Opening the Atlas…</p>
		{:else if !entry}
			<p class="p-8 text-center text-muted">
				{isGm
					? 'Draw a region on a world map to give it an Atlas page.'
					: 'No landscapes have been revealed to you yet.'}
			</p>
		{:else}
			{@const current = entry}
			<section
				class={[
					'relative isolate flex items-end overflow-hidden bg-night',
					current.image ? 'min-h-[clamp(260px,52vh,560px)]' : 'min-h-48',
				]}
				aria-live="polite"
			>
				{#if current.image && current.image !== failedImage}
					<button
						class="group absolute inset-0 cursor-zoom-in"
						aria-label="Expand picture of {current.name}"
						onclick={() => (expanded = true)}
					>
						{#key current.image}
							<img
								class="size-full object-cover"
								src={imageUrl(campaignId, current.image)}
								alt={current.name}
								onerror={() => (failedImage = current.image)}
							/>
						{/key}
						<span class="absolute inset-0 bg-linear-to-t from-black/95 via-black/25 to-transparent"
						></span>
						<span
							class="absolute top-4 right-4 rounded-lg bg-night/75 px-3 py-1 text-sm group-hover:text-accent"
						>
							Expand ↗
						</span>
					</button>
				{/if}
				<div class="pointer-events-none relative w-full p-5 text-shadow-map sm:p-8">
					<p class="text-xs font-semibold tracking-[.15em] text-[#f2cd87] uppercase wrap-anywhere">
						{current.path.join(' › ')}
					</p>
					<h3 class="mt-1 text-4xl font-normal text-balance wrap-anywhere sm:text-6xl">
						{current.name}
					</h3>
					{#if current.description}
						<p
							class="mt-2 max-w-2xl text-base leading-relaxed text-pretty whitespace-pre-line wrap-anywhere"
						>
							{current.description}
						</p>
					{/if}
					{#if !current.image && isGm}
						<p class="mt-2 text-sm text-muted">
							Choose a landscape from your gallery to illustrate this region.
						</p>
					{:else if current.image && current.image === failedImage}
						<div class="mt-3 flex flex-wrap items-center gap-3 text-sm">
							<span role="status">Artwork assigned, but the picture couldn’t load.</span>
							<button class="btn btn-sm pointer-events-auto" onclick={() => (failedImage = null)}>
								Retry picture
							</button>
						</div>
					{/if}
				</div>
			</section>
			<div class="flex flex-wrap items-center gap-2 border-b p-4 text-sm">
				{#if current.closed && !isGm}
					<span class="text-muted">Map closed</span>
				{:else}
					<a class="btn" href={mapUrl(current.targetMapId)} onclick={onclose}>
						{current.targetMapId === here ? 'Return to this map' : 'View region map'}
					</a>
				{/if}
				{#if isGm}
					<button
						class="btn"
						disabled={saving}
						onclick={() => (editing = { image: current.image, description: current.description })}
					>
						{current.image ? 'Edit artwork' : 'Add artwork'}
					</button>
					{#if current.image}
						<button
							class="btn"
							disabled={saving}
							onclick={() => save({ imageRevealed: !current.imageRevealed })}
						>
							{current.imageRevealed ? 'Hide artwork' : 'Reveal artwork'}
						</button>
						{#if live.presentation?.id !== current.id}
							<button
								class="btn btn-primary sm:ml-auto"
								disabled={presenting ||
									!current.public ||
									!current.imageRevealed ||
									live.status !== 'open'}
								onclick={() => onshow(current.id)}
							>
								Show to table
							</button>
						{/if}
					{/if}
					<p class="w-full text-[13px] text-muted">
						{current.closed
							? 'Map closed to players.'
							: 'Map open to those who can see the region.'}
						{#if current.image}
							{current.imageRevealed
								? 'Artwork visible to those who can see the region.'
								: 'Artwork and caption private.'}
							{#if !current.public}
								The whole table must be able to see the region to present it.
							{:else if current.imageRevealed}
								<a href={mapUrl(here) + '?display'} target="odyssey-display">
									Open table display ↗
								</a>
							{/if}
						{/if}
					</p>
					{#if presentationError || saveError}<p class="w-full text-danger" role="alert">
							{presentationError || saveError}
						</p>{/if}
				{/if}
			</div>
			{#if current.places.length}
				<section class="p-4" aria-label="Places of interest">
					<h3 class="mb-3 font-sans text-xs tracking-[.13em] text-muted uppercase">
						Places of interest
					</h3>
					<div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,190px),1fr))] gap-2">
						{#each current.places as pin (pin.id)}
							<button
								class="flex max-w-xs items-center gap-3 rounded-lg border bg-panel-2 p-1.5 text-left text-sm hover:border-accent"
								onclick={() => (placeId = pin.id)}
							>
								{#if pin.image}
									<img
										class="h-12 w-16 shrink-0 rounded object-cover"
										src={imageUrl(campaignId, pin.image, 'thumb')}
										alt=""
										loading="lazy"
									/>
								{:else}
									{@const type = markerType(pin.type)}
									<span
										class="grid h-12 w-16 shrink-0 place-items-center rounded bg-night"
										style:color={type.color}
										title={type.label}
									>
										<MarkerGlyph type={type.id} size={26} />
										<span class="sr-only">{type.label}</span>
									</span>
								{/if}
								<span class="wrap-anywhere">{pin.title}</span>
							</button>
						{/each}
					</div>
				</section>
			{/if}
		{/if}
	</div>
</dialog>

{#if entry && editing && isGm}
	<Modal title={entry.name} onclose={() => (editing = null)}>
		{#if editing.image}
			<MarkerPicture {campaignId} file={editing.image} title={entry.name} />
		{/if}
		<div class="flex flex-wrap gap-2">
			<button class="btn" onclick={() => (picking = true)}>
				{editing.image ? 'Change artwork' : 'Choose from gallery'}
			</button>
			{#if editing.image}<button
					class="btn btn-ghost"
					onclick={() => {
						if (editing) editing.image = null;
					}}
				>
					Remove
				</button>{/if}
		</div>
		<label class="field">
			<span>Caption</span>
			<textarea class="input" maxlength={LIMITS.regionDescription} bind:value={editing.description}
			></textarea>
		</label>
		<p class="text-sm text-muted">
			{entry.imageRevealed && entry.image === editing.image
				? 'This caption will be visible with the artwork.'
				: 'New artwork and its caption stay private until you reveal them.'}
		</p>
		{#if saveError}<p class="text-danger" role="alert">{saveError}</p>{/if}
		<div class="flex justify-end gap-2">
			<button class="btn" onclick={() => (editing = null)}>Cancel</button>
			<button class="btn btn-primary" disabled={saving} onclick={() => editing && save(editing)}>
				Save
			</button>
		</div>
	</Modal>
	{#if picking}
		<Gallery
			{campaignId}
			current={editing.image}
			onpick={(item) => {
				if (editing) editing.image = item.file;
				picking = false;
			}}
			onclose={() => (picking = false)}
		/>
	{/if}
{/if}
{#if place}
	<Modal title={place.title} onclose={() => (placeId = '')}>
		{#if place.image}<MarkerPicture {campaignId} file={place.image} title={place.title} />{/if}
		<p class="whitespace-pre-line wrap-anywhere">{place.description}</p>
		<button class="btn justify-self-end" onclick={() => (placeId = '')}>Back to Atlas</button>
	</Modal>
{/if}
{#if expanded && entry?.image}
	<PictureViewer
		src={imageUrl(campaignId, entry.image)}
		title={entry.name}
		onclose={() => (expanded = false)}
	/>
{/if}
