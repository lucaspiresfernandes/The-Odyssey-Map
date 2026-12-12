# Repository Guidelines

## Project Structure

Wayfinder is a real-time campaign map built with SvelteKit, TypeScript, Bun, and SQLite.

- `src/routes/` contains pages and HTTP endpoints. `src/lib/components/` holds Svelte UI, and `src/lib/client/` holds browser state and map tools.
- `src/lib/server/` contains database access, commands, and visibility rules. `src/lib/shared/` holds types and rules used by both client and server. `ws/server.ts` runs the WebSocket service.
- `static/` and `src/lib/assets/` hold static and bundled assets. `scripts/atlas/` generates map images under `maps/`. Uploaded images and the local database live under `data/`. Both `maps/` and `data/` are Git-ignored.

## Development Commands

Run `bun install` and copy `.env.example` to `.env` before starting the app.

- `bun run dev` starts the app on port 5173 and WebSockets on port 3001 with the example settings. Use `bun run dev:lan` to test from another device.
- `bun run seed` optionally creates a demo campaign and prints GM login and player invite details.
- `bun run build` creates the production build. `bun run start` serves it with the WebSocket service.
- `bun run db:generate` generates Drizzle migrations after edits to `src/lib/server/schema.ts`. Commit the generated SQL and migration metadata in `drizzle/` with the schema change.

## Coding Style

Follow `.prettierrc` for tabs and single quotes. Use PascalCase for Svelte components (`MapCanvas.svelte`), camelCase for TypeScript identifiers, and `.svelte.ts` for TypeScript modules that use Svelte runes. Preserve SvelteKit route filenames such as `+page.server.ts` and `+server.ts`.

## Testing

Use `bun:test` and colocate `*.test.ts` files with the code they cover. Name tests for observable behavior. `bun run test` runs Svelte and TypeScript checks followed by unit tests. Use `bun test src/lib/shared/grid.test.ts` for a focused run. `bun run test:e2e` builds the app and exercises GM and player flows over HTTP and WebSockets with a temporary database. Deploy CI runs both suites and has no configured coverage threshold.

## Commits & Pull Requests

Use short, descriptive commit subjects that state what changed, following examples like `A region can be moved to another spot of the map`. In pull requests, summarize the behavior change, report the checks you ran, link related issues when available, and attach screenshots for visible UI changes. Pushes to `master` trigger the deployment workflow.
