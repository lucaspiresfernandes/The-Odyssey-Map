<script lang="ts">
	interface Props {
		label: string;
		query: string;
		matches: number | null;
	}

	let { label, query = $bindable(), matches }: Props = $props();
	let input: HTMLInputElement;

	function clear() {
		query = '';
		input.focus();
	}
</script>

<div class="flex items-center gap-3">
	<div class="relative min-w-0 flex-1">
		<svg
			class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			aria-hidden="true"
		>
			<circle cx="10" cy="10" r="7" />
			<path d="M15 15l6 6" />
		</svg>
		<input
			class="input px-10 [&::-webkit-search-cancel-button]:hidden"
			type="search"
			aria-label={label}
			placeholder={label}
			autocomplete="off"
			bind:this={input}
			bind:value={query}
			onkeydown={(event) => {
				if (event.key === 'Escape' && query && !event.isComposing) {
					event.preventDefault();
					clear();
				}
			}}
		/>
		{#if query}
			<button
				type="button"
				class="absolute inset-y-0 right-0 w-10 cursor-pointer text-lg text-muted hover:text-cream"
				aria-label="Clear search"
				onclick={clear}>×</button
			>
		{/if}
	</div>
	<span class="empty:hidden text-[13px] whitespace-nowrap text-muted tabular-nums" role="status">
		{#if query.trim() && matches !== null}
			{matches === 0 ? 'No matches' : matches === 1 ? '1 match' : `${matches} matches`}
		{/if}
	</span>
</div>
