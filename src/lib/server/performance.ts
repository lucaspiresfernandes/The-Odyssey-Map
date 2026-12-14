import { setTimeout } from 'node:timers';

// Only route templates and operation names go to the service log. URLs can
// contain invite tokens, MCP keys and the names of private uploads.
const enabled = process.env.PERF_LOG === '1' ||
	(process.env.PERF_LOG !== '0' && process.env.NODE_ENV === 'production');

interface Samples {
	count: number;
	errors: number;
	totalMs: number;
	maxMs: number;
	maxWaitMs: number;
	maxEstimateMiB: number;
}

const samples = new Map<string, Samples>();
let timer: ReturnType<typeof setTimeout> | undefined;

function report() {
	timer = undefined;
	const operations = Object.fromEntries([...samples].map(([key, s]) => [key, {
		count: s.count,
		errors: s.errors,
		meanMs: Math.round(s.totalMs * 10 / s.count) / 10,
		maxMs: Math.ceil(s.maxMs),
		...(s.maxEstimateMiB ? { maxWaitMs: Math.ceil(s.maxWaitMs), maxEstimateMiB: s.maxEstimateMiB } : {})
	}]));
	samples.clear();
	console.info(JSON.stringify({
		type: 'wayfinder.performance',
		rssMiB: Math.ceil(process.memoryUsage.rss() / 1024 ** 2),
		peakRssMiB: Math.ceil(process.resourceUsage().maxRSS / 1024),
		operations
	}));
}

export function recordTime(
	operation: string,
	start: number,
	failed = false,
	waitMs = 0,
	estimate = 0
) {
	if (!enabled) return;
	const elapsed = performance.now() - start;
	const s = samples.get(operation) ?? {
		count: 0, errors: 0, totalMs: 0, maxMs: 0, maxWaitMs: 0, maxEstimateMiB: 0
	};
	s.count++;
	if (failed) s.errors++;
	s.totalMs += elapsed;
	s.maxMs = Math.max(s.maxMs, elapsed);
	s.maxWaitMs = Math.max(s.maxWaitMs, waitMs);
	s.maxEstimateMiB = Math.max(s.maxEstimateMiB, Math.ceil(estimate / 1024 ** 2));
	samples.set(operation, s);
	timer ??= setTimeout(report, 60_000).unref();
}
