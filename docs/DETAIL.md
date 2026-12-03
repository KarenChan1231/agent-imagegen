# Image control bar (artclaw / mori)

A capsule sits under the composer showing the current platform, mode and parameter summary (e.g. `artclaw image manual Banana2+ · 9:16 · 4K · ×2`, or after switching, `mori image manual gemini-3.1-flash-image · 1:1 · 2K · high · ×1`). Hovering it opens the parameter panel — no need to aim at a tiny chevron any more. On the home screen (before the first message) the capsule attaches to the right of the hero title row.

## Platform switch

The first control under the panel title switches between `artclaw` and `mori`; the whole panel re-renders with it.

| | artclaw | mori |
| --- | --- | --- |
| Accent | blue | violet |
| Ratio | includes Auto, 16 options | no Auto; 10 / 13 / 7 per model |
| Resolution | segmented Auto / 1K / 2K / 4K | **slider** 1K / 2K / 4K |
| Quality | none | **slider**, scale per model (low/med/high or + xhigh/max) |
| Channel | cheap / official | none — mori has no such dimension |
| Count | 1–4 | 1–4 |
| Canvas | none (images return to the chat) | **a typed name always creates, or pin one from the list**, rows show `name · changed 3 h ago`; an empty name uses the conversation name |
| Summary row | yes | yes, mirroring mori's own `1K · 1:1 · high · 1` bar |

After switching you never have to name the tool in chat: the prompt layer injects that platform's tool prefix, budget field and call flow, and forbids calling the other platform's image tools in the same turn.

**Scoped per session.** Platform and parameters follow the conversation; the home screen edits the global default that new sessions inherit. Each platform keeps its own parameters, so switching back restores what you had. A platform whose MCP is missing is dimmed with a dot and a hover explanation.

## Three modes

| Mode | Behaviour |
| --- | --- |
| Off | Injects nothing at all — identical to not having the plugin |
| Auto | The model decides whether an image is needed and what parameters to use; only stops for budget |
| Manual | Follows the panel exactly; generates immediately for image-shaped requests without asking |

**Scoped per session.** Each session remembers its own mode and parameters — switch this one to Off without affecting the rest. The home screen edits the global default that new sessions inherit. Up to 40 session overrides are kept, evicted least-recently-used first.

## Parameters

artclaw:

- **Model**: Banana2+ / Banana2.1 / BananaPro+ / Banana2L / GPT2.6 Design / GPT2.5 Design / GPT2 Design / Jimeng 4.6 / Jimeng 4.5 / Grok2 text / Grok2 image / Z Portrait. Hover for a one-line trait.
- **Aspect ratio**: 16 options (Auto / 1:1 / 3:2 / 2:3 / 4:3 / 3:4 / 5:4 / 4:5 / 16:9 / 9:16 / 2:1 / 1:2 / 21:9 / 9:21 / 3:1 / 1:3), each drawn as a thumbnail in its real shape.
- **Resolution**: Auto / 1K / 2K / 4K; the grid density inside each cell maps to pixel count.
- **Channel**: cheap-and-slow (falls back to official only within budget) or official-fast.

mori:

- **Model**: Nano Banana 2 / 2.1 / Pro, GPT Image 2.6 fast·precise, GPT Image 2.0 / 2.5 / 2.5 fast·precise, Midjourney V8.2 (four per group, billed per group). The flyout lists icon, title and subtitle.
- **Ratio / resolution**: the model dictates the allowed set (Midjourney is 1K only).
- **Quality**: shown only when the model declares steps; the banana models ignore it entirely, so it is hidden rather than offered.
- **Count**: 1–4.
- **Canvas**: results are appended to one canvas, so the destination is a real parameter and sits above every render control. **Two modes, no name resolution.** Create: with the list on “New canvas”, the typed name goes straight to `mori_create_canvas` — **even when a canvas of that name already exists**, because mori allows duplicates and reusing one would append new renders to somebody else's board; the field defaults to the conversation title, is saved per session, and an empty or over-long value falls back to it (without a name at all, the model picks a short one). Pin: picking a row locks the id, greys the field read-only and shows that canvas's name; the model uses only that id and never creates or renames — switch back to “New canvas” to rename. Pinning leaves the typed name untouched, so switching back restores what you had written rather than the canvas you just peeked at. The list is fetched straight from the platform (15 s cache, the refresh button bypasses it); rows show the canvas name plus **when it last changed** (`changed just now` under a minute, `changed N min ago`, `changed N h ago`, `changed N d ago` within a week, then `MM-DD`) and the platform's default target is tagged `· default`. Revision and node counts are deliberately absent — they do not answer "is this the board I drew on yesterday".

Both:

- **Count** is a **per-batch cap** — larger jobs are submitted in batches, each quoted separately.
- **Budget cap**: hard cumulative credit limit across batches, default 200.
- **Aesthetic style** (from v0.12.0): one dropdown reading your own library (`mori_list_library_styles`, fetched by the Host with a 5 min cache), **three at most** — that is what the platform accepts as `libraryStyleIds`. The ids ride along with `mori_generate_image` and **the platform resolves them**; the plugin downloads, caches and copies nothing, so there is no write API to wait for beyond the library permission. The row sits **above the model row**: look first, then who draws it. Each row carries the style's one-line description, and **hovering a row pops that style's cover beside the panel** (≤260×220, `object-fit:contain` so nothing is cropped): the catalogue only publishes `referenceCount`, the asset ids live in `mori_get_library_style`, so the Host resolves one cover on demand and caches its bytes at `$DSH_HOME/artclaw-imagegen/previews/style-<asset>.jpg` — the second hover is instant. A style with no cover, or a fetch that fails, shows nothing at all: a broken-image icon reads as a broken picker. The list itself draws no thumbnails; loading 77 images to open a dropdown would only make it sluggish. There is a search box (name and description), rows grey out with "3 is the limit" once you have three, and the last row clears the selection. **`mori_quote_image` never carries styles** (it takes strict-schema `settings` only), so picking a style cannot change the quote. A style decides look and material feel; the prompt still describes form, structure and CMF.

Options the selected model does not support are hatched, dimmed and unclickable.

## Smart tools (mori)

One extra row in the panel: `⚡ Smart tools · N`. It opens a sheet over the parameter view; closing it returns to your settings untouched.

- **Three jobs only**: list the tools the platform has published (grouped by category, searchable) → render a form from **that tool's own declared slots** → prepare, confirm the cost, run, watch progress, collect results. Tools are authored on the mori website; the plugin does not create tools — MCP exposes no such call.
- **The form is not guessed**: slots come from `inputs` in `get_smart_tool`, including `visibleWhen` / `requiredWhen` / `presets` / `maxImages`. Conditions are evaluated locally with the platform's operator set (equals / notEquals / includes / notEmpty / empty / gt / gte / lt / lte, plus all / any), so unrelated slots disappear the moment you switch 「编辑方式」, exactly as on the site. Unknown control types degrade to a text box instead of vanishing — silently dropping a slot would submit an incomplete workflow.
- **Prepare is a zero-credit preview**: it assembles the real prompt + settings and returns the total cost plus a `preparationId`. No image, no charge. The panel shows the cost and lets you expand the prompt about to be submitted.
- **Run is what spends**: it carries the `preparationId` and the panel's budget ceiling (default 200). Over the ceiling the platform rejects it outright (`预计积分超过本次允许上限`) rather than charging halfway. The canvas revision is re-read right before submitting.
- **"Render" hands the plan to the agent, it does not submit silently**: the panel records the prepared plan (`preparationId`, cost) on the conversation and sends one short line for you — *Render with the "…" smart tool*. The agent in the chat does the actual call, so you watch it start, can close the panel meanwhile, and the images still come back to the strip. The tool's long prompt never enters the conversation.
- **The panel creates the canvas itself**: the "＋" beside the name field calls the platform directly and pins the conversation to the new board — no more prompt-level "remember to create one", which is how a board with the wrong name (or none) got made.
- **Results land on the canvas**: over MCP, mori creates the node at submit time and wires reference edges, so images appear on the canvas you picked. The panel surfaces thumbnails and links; the original stays on the canvas.
- **Image slots**: candidates are the current canvas assets (`list_assets`), and you can also click **Upload images** to pick a local file — the plugin inlines it as a data URL, hands it to `mori_import_image`, and writes the returned id straight into the slot. An upload creates no canvas node (it is only a reference), which also means it will not stay in the picker after a reload: drop it on the canvas in the web app if you need it long term. 8 MB per file.
- Without mori connected or without a canvas, the entry still opens but the form warns first and the run button stays disabled.

## Credits

artclaw shows `unit price × count` live, priced from the selected model / channel / resolution. Exceeding the budget cap turns the row red and offers a one-click "use as this run's cap".

mori's price is asked for rather than stored: every parameter change triggers one `mori_quote_image` call from the host (cached for 60 s per parameter set), and the panel shows `unitPoints × count` live. There is no local price table on purpose — the price moves with model and resolution (a factor of five from 1K to 4K for the same model) and quality never enters it, so a mirrored table would be wrong.

## Streaming results

During a batch the capsule shows `n/count` progress, the model fetches and posts each image the moment it appears, and the panel's "recent" list keeps this session's history with thumbnails, clearable per session.

## How the recent list finds your images (canvas source)

The recent list is filled by the panel asking the host every 9 s: `/sync` reads a canvas and turns image nodes it has not seen before into thumbnails. **Which canvas** used to be the plugin's main source of missing images — the panel only knew the board it had pinned, while the agent usually drew on a board of its own, so the image existed and the list stayed empty. The order is now:

1. **The board handed to the agent** (`agentCanvasId`, per conversation). The host records it at **prompt assembly**, the only moment the coming board is known before any image exists; a smart-tool handoff (`/tool/handoff`) records it too.
2. The smart-tool plan's board (`toolPlan.canvasId`).
3. The board pinned in the panel (`canvasId`).
4. Any other board the panel sent with the poll (`canvasIds`, several at once are fine).
5. Only then the account default (`defaultCanvasId`) — the literal `default` board on the platform, not "the canvas currently open".

Two further patches cover first contact and background tabs:

- **Adoption by name**: when the panel only carries a name (`canvasName`), the agent creates a board with that name as the prompt tells it to, and the id it receives never travels back to the panel. The host looks the name up and adopts the **newest live match** into `agentCanvasId`.
- **A young board reports on first sight**: normally the first read of a canvas only seeds it (otherwise a year-old board would report a hundred old nodes as "just generated"). A board created within the last hour is the exception — its nodes were drawn for this request, so they are reported.
- **Coming back to the tab polls at once**: a hidden tab does not poll (battery, credits), but becoming visible again triggers an immediate poll instead of waiting out the interval.

## Updating

The plugin reads `latest.json` from the repository root; when the panel shows "New version", one click on "Update" verifies the sha256, unpacks to a temp directory, backs the old files up to `.backup/<old version>/`, and replaces only `index.js`, `client.js`, `package.json`, `cordis.patch.yml`, `icon.svg` plus `locale/` and `docs/`. **Restart DSH** to load it; if anything breaks, copy `.backup/<version>/` back.

**Three sources, `@latest` first.** A check reads jsDelivr's `@latest` (a tag alias, served fresh), then `@main`, then GitHub raw. **Branch refs are cached**: jsDelivr keeps `@main` for about 12 hours and purges are throttled to roughly one an hour, so for half a day after a release `@main` still returns the previous feed — and timestamp params like `?t=` do not bypass that. Hence the first source must be `@latest`. From mainland networks GitHub raw fails in about 50 ms with no HTTP status at all, while the reverse is true for some overseas users, so raw stays last. **When all three fail the panel says so** — "Update check failed · network" plus a retry button, with each source's own error on hover (the two jsDelivr entries carry `@latest` / `@main` so they can be told apart). That failure used to be completely silent, which made "there is no update button" and "you are up to date" look identical.

Checks and installs both pass `fresh` and skip the 6 h cache: otherwise two checks either side of a restart could disagree about the same feed.

`latest.json` carries a `sources` array whose order was **measured, not preferred**: on one release, tested both ways, the GitHub release asset was the one that answered on a direct connection (`200`, 141,143 B, 3.4 s, sha ok) and the one that failed behind a proxy (`000`), while jsDelivr and raw were the other way round. No single URL always works, so the client tries them in order, checks the sha256 of every delivery, reports only when all fail, and puts each host's own result in the panel tooltip. The older `url` field stays, equal to the first source, for clients that predate the array.

**jsDelivr does cache `.zip`** - but the first request for an uncached pack answers 301 to origin (`raw.githubusercontent.com`), and the direct 200 only appears tens of seconds later. A 301 right after a successful warm-up therefore means "still fetching from origin", not "never cached", so the release script logs it as in-progress and retries once after 30 s instead of calling it a failure.

**The pack is reproducible**: `release.mjs` writes the zip itself (no `Compress-Archive`), entries sorted by path with fixed timestamps and a fixed compression level, so two builds of one tree are byte-identical. The self-test check `pack: two builds of the same tree produce the same zip` guards it - an unreproducible pack makes the feed describe a file the release asset is not, and every update then fails its sha check. The zip **must be uploaded as a release asset**, or source 1 is a permanent 404.

The pack itself lives in the repository's `releases/` directory and `latest.json` pins its `url` to the **version tag** (`@v<version>`): GitHub raw and release assets are unreachable from mainland China and jsDelivr can only mirror files git actually has — but pinning the tag is not just tidier. A branch snapshot is the tree from before the release, so the freshly published pack simply is not in `@main` and every update click would 404; a tag path is immutable and cache-free. The release script purges the `@latest` feed as a courtesy (a failed purge only warns, since the tag and commit are what make a version reachable); the zip needs no purge.

## Self-test

```bash
node scripts/selftest.mjs            # 45 checks; green or it is not done
node scripts/selftest.mjs --verbose  # prints every verdict (without it, only failures and warnings)
node scripts/selftest.mjs --strict   # treat "packed zip lags the tree" as failure
```

**Warnings ignore `--verbose`**: the document-drift line below prints `behind the tree: …` even in a plain `--strict` run, and stays silent when nothing drifts. The moment a warning matters most is the moment nobody remembers to add `--verbose`.

**A bare clone has no `../dist`** (the pack lives beside the repository, not in it): the five pack checks `skip` and the summary reads `39/39 checks passed (5 pack checks skipped — no ../dist)`. Under `--strict` exactly **one** of them fails, naming the fix (`node scripts/release.mjs <version>`), and the other four still `skip`: `--strict` means "this is a release", where a missing pack is a real error — but five copies of the same sentence would only bury it. The summary spells both tallies out (`39/40 checks passed (1 failed, 4 pack checks skipped — no ../dist)`) so nobody reads `39/40` as "one check went missing".

No browser, no DSH, no network: the script points `DSH_HOME` at a throw-away directory with no `.credentials.yaml`, so every bridge call fails locally with `no-credential` and the assertions cover **response shapes**, never platform answers. It covers `node --check` on both halves, `package.json` identity plus `latest.json` agreement (including that its `url` is the jsDelivr path for the same version, that every `locale/*.json` declares a `meta.detail` which really exists and uses the right name (`docs/DETAIL.md` for English, `docs/DETAIL.<lang>.md` otherwise), and that `DETAIL.md` holds the English body while `DETAIL.zh.md` holds the Chinese one — the host loads the declared path and nothing else, so a wrong path is indistinguishable from a missing page), unpacking the real `../dist/` zip with the plugin's own `unzipTo` (9 required entries including both detail documents and both locale files, that every packed locale declares a detail path the pack really contains, no `releases/` inside the pack, and byte equality of `index.js` / `client.js` when the versions match), the pure decisions (`canvasCandidates`, `youngCanvasIds`, `normalize`, `promptText`, `cmpVersion`), a state.json round-trip that proves per-session overrides survive a read, and the real routes through a stub cordis context (`state` / `set` / `sync` / `gallery` / `push` / `clear` / `img` bounds / 404 / 403 / scoped section registration / canvas remembered at prompt assembly).

The seven documents the pack carries (`README.md`, `AGENTS.md`, `KNOWN-LIMITATIONS.md`, `docs/DETAIL.md`, `docs/DETAIL.zh.md`, `locale/en.json`, `locale/zh.json`) are compared too, but drift there is **reported and never fatal**, not even under `--strict`: a doc fix is committed and pushed on its own, well before the next pack. The check exists so that "I am reading the current docs" is never an assumption — it prints `behind the tree: …` (with or without `--verbose`) and tells you the pack is older than what you are looking at.

`index.js` exports a `__test` object (`normalize` / `promptText` / `canvasCandidates` / `youngCanvasIds` / `unzipTo` / `readState` / `writeState` / `settingsOf` / `storeSession` / `cmpVersion` / `seenCanvasNodes` / `DEFAULTS`) for that script only; the host never reads it.

## Requirement

Each platform is wired separately; a missing one only disables itself:

- artclaw: `https://artclaw.cc/api/external/mcp` + credential `ARTCLAW_AGENT_TOKEN`
- mori: `https://morinet.chat/mcp` + credential `MORI_MCP_TOKEN` (the value **must** carry the `Bearer ` prefix — the bare token from the platform's JSON snippet is rejected as `invalid_token`)

Without one, the panel shows an amber notice under that platform and the model will not pretend it can generate.

## Implementation

- **Host** (`index.js`): `webServer` prefix route `/artclaw-imagegen/api` (`state` / `set` / `quote` / `sync` / `canvases` / `canvas/create` / `styles` / `style/preview` / `gallery` / `push` / `clear` / `img` / `preview` / `assets` / `asset/import` / `tools` / `tool` / `tool/prepare` / `tool/handoff` / `tool/run` / `tool/status` / `tool/cancel` / `balance` / `save/*` / `update/check` / `update/apply`); both catalogues live in `PLATFORMS` (models, ratios, resolutions, capability flags, budget field name, tool prefix, endpoint, credential name) and `/state` returns both so a switch needs no second request; `quote`, `canvases` and `styles` reach `morinet.chat/mcp` directly through `moriCall`, while `style/preview` goes `mori_get_library_style` (cover id) then `mori_read_library_image` (asset id only, no canvas) for the bytes (credential from `.credentials.yaml`, last SSE `data:` frame), never through DSH's MCP client; `systemPrompt.section` injects the control text through `artclawPrompt` or `moriPrompt`, plus a per-session scoped section registered in `agent/created` (same name, shadows the global one); a `pending` drop directory is drained every 1.5 s into `gallery.json`.
- **Client** (`client.js`): registers `conversation.composer.dock` (in-session) and `shell.overlay` (home hero row); the panel portals to `document.body` and flips above/below the composer so it never overflows the viewport; the platform accent is one set of `--aci-acc` variables overridden on `.is-mori`, and the control grammar (grid vs slider) follows the platform capability flags.
- Data lives in `$DSH_HOME/artclaw-imagegen/`: `state.json` (each session's `platform` / `policy` / `canvasId` / `agentCanvasId` / `toolPlan` / `libraryStyleIds` override), `gallery.json`, `gallery/`, `media/`, `pending/`. Overrides survive a host restart: `SESSION_LIMIT` is 40, evicted least-recently-used first.

## Theme

The strip follows the DSH light/dark preference: it reads `colorScheme` from the theme service and listens to `theme/change`. Dark keeps the artclaw navy palette; light switches to a white-card, dark-text counterpart of the same tokens. When the theme service is unavailable, it falls back to sampling the page background luminance.
