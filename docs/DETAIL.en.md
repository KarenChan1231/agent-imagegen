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

## Requirement

Each platform is wired separately; a missing one only disables itself:

- artclaw: `https://artclaw.cc/api/external/mcp` + credential `ARTCLAW_AGENT_TOKEN`
- mori: `https://morinet.chat/mcp` + credential `MORI_MCP_TOKEN` (the value **must** carry the `Bearer ` prefix — the bare token from the platform's JSON snippet is rejected as `invalid_token`)

Without one, the panel shows an amber notice under that platform and the model will not pretend it can generate.

## Implementation

- **Host** (`index.js`): `webServer` prefix route `/artclaw-imagegen/api` (`state` / `set` / `gallery` / `push` / `clear` / `img`); both catalogues live in `PLATFORMS` (models, ratios, resolutions, capability flags, budget field name, tool prefix, endpoint, credential name) and `/state` returns both so a switch needs no second request; `systemPrompt.section` injects the control text through `artclawPrompt` or `moriPrompt`, plus a per-session scoped section registered in `agent/created` (same name, shadows the global one); a `pending` drop directory drained every 1.5 s into `gallery.json`.
- **Client** (`client.js`): registers `conversation.composer.dock` (in-session) and `shell.overlay` (home hero row); the panel portals to `document.body` and flips above/below the composer so it never overflows the viewport; the platform accent is one set of `--aci-acc` variables overridden on `.is-mori`, and the control grammar (grid vs slider) follows the platform capability flags.
- Data lives in `$DSH_HOME/artclaw-imagegen/`: `state.json` (including each session's `platform` override), `gallery.json`, `gallery/`, `pending/`.

## Theme

The strip follows the DSH light/dark preference: it reads `colorScheme` from the theme service and listens to `theme/change`. Dark keeps the artclaw navy palette; light switches to a white-card, dark-text counterpart of the same tokens. When the theme service is unavailable, it falls back to sampling the page background luminance.
