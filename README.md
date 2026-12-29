# berufenet-chat

A terminal chat application that helps users find a fitting occupation from a local [BERUFENET](https://web.arbeitsagentur.de/berufenet/) dataset. It talks to any OpenAI-compatible chat completions endpoint with tool/function-calling support and lets the model query the occupation dataset through a small set of tools.

## Requirements

- Node.js 24
- An OpenAI-compatible chat completions endpoint that supports tool calling
- A local copy of the BERUFENET Markdown dataset in `berufenet/*.md` (read-only input, not tracked in this repository)

## Configuration

Copy `.env.example` to `.env` and fill in the values:

| Variable | Required | Description |
| --- | --- | --- |
| `OPENAI_BASE_URL` | yes | Base URL of the OpenAI-compatible endpoint (for example `https://api.openai.com/v1`) |
| `OPENAI_API_KEY` | yes | API key for the endpoint |
| `OPENAI_MODEL` | yes | Model identifier to request |
| `UI_LANGUAGE` | no | CLI language: `de` (default) or `en`. Slash command names are identical in both languages; the assistant replies in the user's language |
| `MODEL_CONTEXT_WINDOW` | no | Positive integer overriding the model context window (defaults to the built-in default) |
| `MODEL_MAX_TOKENS` | no | Positive integer overriding the maximum output tokens (defaults to the built-in default) |

A missing required variable or an invalid `UI_LANGUAGE` value produces an error naming the offending variable.

## Install and run

```sh
npm install
npm start
```

`npm start` builds the local index from `berufenet/*.md` on first run and caches it in `.cache/index.json`; later runs reuse the cache until the dataset changes. Building also emits the CLI entry point at `dist/src/index.js` (`npm run build`), and `package.json` exposes a `berufenet-chat` bin.

## Tests

```sh
npm test
npm run typecheck
npm run build
```

The tests use temporary fixtures and `node:test`; they require neither network access nor an API key.

## CLI

The interactive experience is a full-screen TUI built on `@earendil-works/pi-tui` with a scrollable transcript, Markdown-rendered messages, a multi-line editor (Enter submits, Shift+Enter inserts a newline), slash-command autocomplete, and a key-hint footer. The session ends through `/quit`; Ctrl+C and Ctrl+D are not bound to any app action. When stdin or stdout is not a TTY (for example with piped input), the app falls back to a readline REPL with the same commands.

Slash commands:

- `/help` – show available commands
- `/new` – start a new chat (clears the conversation history and re-seeds the opening assistant message)
- `/facets` – list all Berufstyp and Berufsgruppe values with counts
- `/search <query>` – search occupations directly through the local index
- `/job <ID> [section]` – show occupation details directly, optionally filtered by section heading
- `/quit` – quit the chat

Every new chat starts with a localized opening assistant message that is also seeded into the agent history.

## Tools

The model can call four tools:

- `search_jobs` – BM25 search over title, bezeichnung, and section text with optional `berufstyp`/`berufsgruppe` filters and `limit`/`offset`; returns compact results with `id`, `title`, `berufstyp`, `berufsgruppe`, `url`, and `snippet`
- `list_jobs` – list occupations with the same optional filters and pagination
- `get_job` – fetch an occupation's details and BERUFENET URL by `id`, optionally filtering sections by a heading substring; very long sections are truncated
- `list_facets` – return the current Berufstyp and Berufsgruppe values with counts

The system prompt is generated from the index at startup and injects the total occupation count plus every Berufstyp and Berufsgruppe with counts, tool guidance, and behaviour rules (including formal German address and Markdown links to BERUFENET URLs).

## Architecture

The source is split into UI-agnostic core logic in `src/core/`, terminal UI in `src/tui/`, and a single composition root and CLI entry point in `src/index.ts`. `src/core/` does not import from `src/tui/` or `@earendil-works/pi-tui`.

- TypeScript (ESM, strict) on Node.js 24
- `@earendil-works/pi-agent-core` – `Agent` loop with tool execution and streaming events, wrapped by `src/core/agent.ts`
- `@earendil-works/pi-ai` – custom OpenAI-compatible provider and model built from the `.env` config (`src/core/provider.ts`)
- `@earendil-works/pi-tui` – full-screen TUI components (`src/tui/tui-app.ts`, `transcript.ts`, `footer.ts`, `theme.ts`)
- `@earendil-works/pi-schema` – tool argument validation
- `dotenv` – `.env` loading

The data layer lives in `src/core/berufenet/`: `parse.ts` parses BERUFENET Markdown files, `index.ts` builds and caches the index with facet counts (invalidated by file count, max mtime, and total size), and `search.ts` implements a German-aware tokenizer (umlauts and ß normalized), BM25 ranking with title boosting, snippet extraction, filtering, and lookup. Shared application logic lives in `src/core/`: configuration in `config.ts`, the system prompt in `prompt.ts`, the tool definitions in `tools.ts`, slash-command handling in `commands.ts`, and error formatting in `format.ts`. Terminal frontends live in `src/tui/`: the full-screen TUI in `tui-app.ts` and the readline fallback in `repl.ts`. User-visible strings are split between shared `de`/`en` catalogs in `src/core/i18n.ts` and TUI-only strings in `src/tui/i18n.ts`.

## Data source

The occupations come from [BERUFENET](https://web.arbeitsagentur.de/berufenet/), the German Federal Employment Agency's occupational information database. Each occupation file has a `# Title` heading, a `- **Key:** value` header list (`Berufstyp`, `Berufsgruppe`, `ID`, `Bezeichnung`, `Quelle`), and `##`–`######` sections. Tool results and assistant recommendations link to the occupation's BERUFENET page using the `Quelle` URL when it is a valid HTTP(S) URL, otherwise `https://web.arbeitsagentur.de/berufenet/beruf/<id>`.

## License

[MIT](LICENSE)
