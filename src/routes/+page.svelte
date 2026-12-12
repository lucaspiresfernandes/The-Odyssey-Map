<script lang="ts">
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import Modal from '#lib/components/Modal.svelte';
	import ToolButton from '#lib/components/ToolButton.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	/** A campaign is being made from a file, and what went wrong with the last one that was tried. */
	let importing = $state(false);
	let importError = $state('');

	/**
	 * Makes a new campaign out of a file that was exported from one. The file
	 * is sent as it is, however big, and the new campaign is opened once it
	 * is there.
	 */
	async function importFrom(input: HTMLInputElement) {
		const file = input.files?.[0];
		input.value = '';
		if (!file || importing) return;
		importing = true;
		importError = '';
		try {
			const response = await fetch('/import', {
				method: 'POST',
				headers: { 'content-type': 'application/x-tar' },
				body: file
			});
			const body = (await response.json().catch(() => null)) as {
				ok?: boolean;
				id?: string;
				error?: string;
			} | null;
			if (body?.ok && body.id) return await goto(`/c/${body.id}`);
			importError = body?.error ?? 'Something went wrong.';
		} catch {
			importError = "Can't reach the server.";
		} finally {
			importing = false;
		}
	}

	/**
	 * The campaign whose link for an AI the GM is looking after, by its id.
	 * The link lets an assistant that speaks MCP in as the GM: see src/routes/mcp.
	 */
	let linking = $state<string | null>(null);
	const linked = $derived(data.campaigns.find((campaign) => campaign.id === linking) ?? null);
	/**
	 * The address just made for it. It holds the key, which the server tells
	 * once and keeps only the hash of: it is here until the dialog is closed.
	 */
	const address = $derived(
		form?.form === 'ai' && 'key' in form && form.id === linking && form.key
			? `${typeof location === 'undefined' ? '' : location.origin}/mcp/${form.key}`
			: null
	);
	let copied = $state(false);

	async function copyAddress() {
		if (!address) return;
		try {
			await navigator.clipboard.writeText(address);
			copied = true;
		} catch {
			// The address is in the box, to be copied by hand.
		}
	}

	function closeLink() {
		linking = null;
		copied = false;
		// The key goes with the dialog: it is not shown a second time.
		if (form?.form === 'ai') form = null;
	}

	/** The campaign the GM has asked to delete, while they are asked if they mean it. */
	let deleting = $state<{ id: string; name: string } | null>(null);
	/** The answer was yes, and the server has yet to say it is done. */
	let removing = $state(false);

	let mode = $state<'login' | 'register'>('login');
	const shown = $derived(form?.form === 'register' || form?.form === 'login' ? form.form : mode);
	const query = $derived(data.next ? `&next=${encodeURIComponent(data.next)}` : '');

	const panel = 'grid gap-4 rounded-[14px] border bg-panel p-5.5';
	const tab = '-mb-px cursor-pointer border-b-2 px-3 py-2';
	const tabOn = 'border-accent text-cream';
	const tabOff = 'border-transparent text-muted';
</script>

<main class="mx-auto grid max-w-130 gap-7 px-5 pt-[12vh] pb-10">
	<header class="grid gap-1.5 text-center">
		<h1 class="text-[40px] tracking-[0.01em]">Wayfinder</h1>
		<p class="text-muted">A living map you can zoom into forever.</p>
	</header>

	{#if data.user}
		<section class={panel}>
			<div class="flex items-center justify-between gap-3">
				<h2 class="text-xl/tight">Your campaigns</h2>
				<form method="POST" action="?/logout" class="flex items-center gap-2 text-sm" use:enhance>
					<span class="text-muted">{data.user.name}</span>
					<button class="btn btn-sm btn-ghost">Log out</button>
				</form>
			</div>

			{#if data.campaigns.length}
				<ul class="grid gap-2">
					{#each data.campaigns as campaign (campaign.id)}
						<li class="flex items-stretch gap-2">
							<a
								href="/c/{campaign.id}"
								class="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-[10px] border bg-panel-2 px-3.5 py-3 text-cream no-underline hover:border-accent"
							>
								<strong class="truncate font-serif text-[17px] font-semibold">{campaign.name}</strong>
								<span class="shrink-0 text-xs text-muted">
									{campaign.role === 'gm' ? 'Game master' : 'Player'}
								</span>
							</a>
							{#if campaign.role === 'gm'}
								<!-- The whole campaign as one file: a backup, or a world to hand on. -->
								<ToolButton
									icon="download"
									label="Export the campaign"
									hint="One file: its maps and its pictures"
									href="/c/{campaign.id}/export"
									download
								/>
								<!-- An assistant let in to read the maps and help shape them. Lit while one has a link. -->
								<ToolButton
									icon="spark"
									label="Let an AI help"
									active={campaign.aiKey}
									onclick={() => (linking = campaign.id)}
								/>
								<!-- Asks first: there is no undo for this one. -->
								<ToolButton
									icon="delete"
									label="Delete the campaign"
									danger
									onclick={() => (deleting = campaign)}
								/>
							{/if}
						</li>
					{/each}
				</ul>
			{:else}
				<p class="text-muted">
					Nothing here yet.
					{data.user.isGuest
						? 'Open an invite link from your GM to join a campaign.'
						: 'Create your first world below.'}
				</p>
			{/if}
			{#if form?.form === 'delete'}
				{#if 'deleted' in form}
					<p class="text-sm text-muted" role="status">Deleted “{form.deleted}”.</p>
				{:else}
					<p class="text-sm text-danger" role="alert">{form.message}</p>
				{/if}
			{/if}

			{#if !data.user.isGuest}
				<form method="POST" action="?/create" class="flex items-end gap-2" use:enhance>
					<label class="field flex-1">
						<span>New campaign</span>
						<input class="input" name="name" placeholder="Name of your world" maxlength="80" required />
					</label>
					<button class="btn btn-primary">Create</button>
				</form>
				{#if form?.form === 'create'}<p class="text-sm text-danger">{form.message}</p>{/if}
				<!-- A campaign that was exported, here or anywhere, comes back as a new one. -->
				<label
					class={['btn btn-ghost justify-self-start', importing && 'pointer-events-none opacity-60']}
				>
					{importing ? 'Importing…' : 'Import a campaign from a file'}
					<input
						class="sr-only"
						type="file"
						accept=".tar,application/x-tar"
						disabled={importing}
						onchange={(e) => importFrom(e.currentTarget)}
					/>
				</label>
				{#if importError}<p class="text-sm text-danger" role="alert">{importError}</p>{/if}
			{/if}
		</section>
	{:else}
		<section class={panel}>
			<div class="flex gap-1 border-b" role="tablist">
				<button
					role="tab"
					aria-selected={shown === 'login'}
					class={[tab, shown === 'login' ? tabOn : tabOff]}
					onclick={() => ((mode = 'login'), (form = null))}>Log in</button
				>
				<button
					role="tab"
					aria-selected={shown === 'register'}
					class={[tab, shown === 'register' ? tabOn : tabOff]}
					onclick={() => ((mode = 'register'), (form = null))}>Create a GM account</button
				>
			</div>

			<form method="POST" action="?/{shown}{query}" class="grid gap-3.5" use:enhance>
				<label class="field">
					<span>Username</span>
					<input
						class="input"
						name="username"
						autocomplete="username"
						value={form?.username ?? ''}
						required
					/>
				</label>
				<label class="field">
					<span>Password</span>
					<input
						class="input"
						name="password"
						type="password"
						autocomplete={shown === 'login' ? 'current-password' : 'new-password'}
						minlength={shown === 'register' ? 8 : undefined}
						required
					/>
				</label>
				{#if form?.message && form.form === shown}
					<p class="text-sm text-danger">{form.message}</p>
				{/if}
				<button class="btn btn-primary">{shown === 'login' ? 'Log in' : 'Create account'}</button>
			</form>

			<p class="text-[13px] text-muted">
				Players don't need an account. They ask to join with the invite link their GM shares.
			</p>
		</section>
	{/if}
</main>

{#if linked}
	{@const campaign = linked}
	<Modal title="Let an AI help with “{campaign.name}”" onclose={closeLink}>
		<p>
			An assistant that speaks MCP, like Claude, can read this campaign's maps and help you shape
			them. It can draw regions, place markers and upload pictures for maps and marker cards.
		</p>
		<p class="text-[13px] text-muted">
			It is let in with a link, as you: it sees what is hidden from the players, and what it
			changes is on the table at once. Undoing a change leaves uploaded pictures in the gallery.
		</p>

		{#if address}
			<div class="flex gap-2">
				<input
					class="input min-w-0 flex-1 text-[13px]"
					value={address}
					readonly
					aria-label="The address for the AI"
					onfocus={(e) => e.currentTarget.select()}
				/>
				<button class="btn btn-primary" onclick={copyAddress}>{copied ? 'Copied' : 'Copy'}</button>
			</div>
			<p class="text-[13px] text-muted" role="status">
				Give the assistant this address as a custom connector, or MCP server. It is shown this
				once, and whoever has it can change the campaign: make a new one if it gets out.
			</p>
		{:else if campaign.aiKey}
			<p class="text-sm" role="status">
				A link has been made for this campaign. It can't be shown again: a new one takes its place.
			</p>
		{/if}
		{#if form?.form === 'ai' && form.message}
			<p class="text-sm text-danger" role="alert">{form.message}</p>
		{/if}

		<div class="flex flex-wrap justify-end gap-2">
			<button type="button" class="btn btn-ghost" onclick={closeLink}>Close</button>
			{#if campaign.aiKey}
				<form method="POST" action="?/aiOff" use:enhance>
					<input type="hidden" name="id" value={campaign.id} />
					<button class="btn">Turn it off</button>
				</form>
			{/if}
			<form method="POST" action="?/aiKey" use:enhance={() => {
					copied = false;
				}}>
				<input type="hidden" name="id" value={campaign.id} />
				<button class={['btn', !address && 'btn-primary']}>
					{campaign.aiKey ? 'Make a new link' : 'Make the link'}
				</button>
			</form>
		</div>
	</Modal>
{/if}

{#if deleting}
	{@const campaign = deleting}
	<Modal title="Delete “{campaign.name}”?" onclose={() => (deleting = null)}>
		<p>
			This deletes the campaign and every map in it, with everything on them: its markers, notes
			and tokens, its pictures, its encounters and its seats.
		</p>
		<p class="text-[13px] text-muted">
			It can't be undone. Export the campaign first if you want a copy to keep.
		</p>
		<form
			method="POST"
			action="?/delete"
			class="flex justify-end gap-2"
			use:enhance={() => {
				removing = true;
				return async ({ update }) => {
					await update();
					removing = false;
					deleting = null;
				};
			}}
		>
			<input type="hidden" name="id" value={campaign.id} />
			<!-- Cancel comes first, so that is where the dialog puts the focus. -->
			<button type="button" class="btn btn-ghost" onclick={() => (deleting = null)}>Cancel</button>
			<button class="btn btn-danger" disabled={removing}>Delete</button>
		</form>
	</Modal>
{/if}
