# Agent Imagegen

One pill under the composer. Hover it (or click) to open the panel, set a platform and its parameters, then ask for the image in the conversation — results come back into the chat and into "Recent".

Two platforms, each connected on its own:

- **artclaw** — Banana / GPT / Jimeng / Grok models, with a channel and a budget.
- **mori** — Nano Banana, GPT Image, Midjourney, plus canvases, quality and the aesthetic style library, and smart tools (product / packaging / e-commerce / brand design).

Both, one, or neither: the strip still works. A platform that is not connected dims one notch and says why, and the model will not pretend it can draw.

## First run

1. **Open the panel** — hover the pill under the composer (no need to hit the little arrow).
2. **Pick a platform** — the first row switches between `artclaw` and `mori`; the whole panel follows.
3. **Set the parameters** — ratio, resolution, model, count. Options the current model does not support are hatched out and cannot be clicked, so nothing is silently ignored.
4. **Ask in the conversation** — e.g. "a white-background product shot, minimal, generous negative space". Attach a reference image when you have one.

Platform and parameters are **per conversation**: switching this one to mori leaves the others on artclaw, and each conversation keeps its own image mode. Changing them on the home screen edits the global default that new conversations inherit.

## Image mode

| Mode | What happens this turn |
| --- | --- |
| Off | Nothing is injected; the plugin may as well not be installed |
| Auto | The model decides whether a picture is wanted and with which parameters; it stops at the budget |
| Manual | The panel's parameters are followed exactly; anything that looks like an image request is drawn without asking back |

## Parameters

**artclaw**

- Model: Banana 2+ / 2.1 / pro+ / 2L, GPT 2.6 / 2.5 / 2 design, Jimeng 4.6 / 4.5, Grok 2 text-to-image / image-to-image, Z portrait. Hover for a one-line description.
- Ratio: 16 options including Automatic; each cell is drawn at its real proportion.
- Resolution: Auto / 1K / 2K / 4K.
- Channel: cheap-and-slow (falls back to official within the budget) or official-fast.
- Count: 1–4, as a per-batch cap. A larger job is submitted in batches, each quoted separately.
- Budget cap: a hard credit limit across batches, 200 by default; over it the row turns red and offers "use as this round's cap".

**mori**

- **Aesthetic style** (above the model): reads your own style library, **one at a time**, submitted with the generation and resolved by the platform. Each row carries a one-line description, and **hovering a row pops its cover image outside the panel**. There is a search box; the last row clears the selection. A style only sets the look — structure, materials and CMF still belong in the prompt. The pick is a **default, not an order**, in auto mode: one style across a 3x3 board leaves nine body shapes lit the same way and buries CMF differences, so sheets that must stay neutral (shape comparison, white-background views, CMF reference) may drop it, while scene and packaging shots may swap in a better-suited style — and the report states, image by image, what was used and what was not. In manual mode the pick is obeyed for every frame. With nothing picked the agent may still choose one itself in auto mode when the task clearly names a look, and it says which one it used and why. It does not create styles: that costs credits, writes into your library, and the library has no delete endpoint. **Using neither a style nor a smart tool is the normal case** — most tasks carry no style and touch no tool; they appear when you asked for that look or that workflow.
- Model: Nano Banana 2 / 2.1 / Pro, GPT Image 2.0 / 2.5 / 2.6 (speed · refined), Midjourney V8.2 (4 images per group, priced per group).
- Ratio / resolution / quality: whatever the chosen model supports; the quality row disappears when the model has no quality tiers.
- Canvas: **create** one (the name defaults to the conversation title) or **pin** an existing one (the field goes read-only). Images are appended to that canvas. A pinned canvas that lands in the trash turns orange and asks for another.
- Count: 1–4.

The panel shows the expected credits: artclaw from its price table, mori by asking the platform on every parameter change (the same set of parameters is not re-quoted within 60 seconds). Prices are not estimated locally — the same model spans five times the price from 1K to 4K.

## Smart tools (mori)

A `⚡ Smart tools` row in the panel opens a sheet: platform tools grouped by product / packaging / e-commerce / brand design, searchable.

1. Pick a tool — the form is rendered from that tool's own declared slots (choosing "edit mode = remove element" makes the unrelated slots disappear, exactly as on the website).
2. **Prepare** — slots are assembled into the real prompt and parameters and the expected credits come back. **Nothing is drawn, nothing is charged**; you can expand and read what would be submitted first.
3. **Render** — the panel hands the plan to the agent in this conversation and posts "use the … smart tool". The agent runs it, so you can watch it start, close the panel and do something else, and the images still come back.

Credits are spent on submit; a plan above the panel's budget is refused by the platform outright rather than half-charged. Image slots can be filled from the current canvas or by uploading a local file (≤ 8 MB).

## Downloading and saving

- **One image at a time**: a batch does not hold results back — each finished image lands in the chat immediately, and the pill shows `n/count`.
- **Recent**: the bottom of the panel lists this conversation's batches with thumbnails (the last 8), clearable on its own. Images are read back from the canvas, so it finds them whichever board the agent drew on.
- **Download folder**: pick one in the panel and originals are saved there after each generation; without one the images stay in the gallery and download individually.

## Requirements

Each platform needs its MCP connected in DSH. Tokens live in your own `~/.dsh/.credentials.yaml`; the plugin ships none:

| Platform | MCP endpoint | Credential |
| --- | --- | --- |
| artclaw | `https://artclaw.cc/api/external/mcp` | `ARTCLAW_AGENT_TOKEN` |
| mori | `https://morinet.chat/mcp` | `MORI_MCP_TOKEN` |

The mori value must keep the `Bearer ` prefix — the bare token from the platform's example is rejected as `invalid_token`. Images stay in your own account or canvas; the plugin only fetches previews and submits work.

## Updates

When "an update is available" appears at the bottom of the panel, click it once: download → verify sha256 → back up the old files to `.backup/<old version>/` → replace in place → **restart DSH**.

- The check asks GitHub's release endpoint first (it knows which release exists), then reads that version's own feed, and only then falls back to the mirrors; a cached mirror lags, so the order cannot be reversed.
- Any failure is written out ("update check failed · reason" plus a retry), and hovering the text shows what each source answered.
- The pack contains only the plugin's own files; if anything goes wrong, copy the files back from `.backup/<version>/`.

## When something looks wrong

- **The platform name is dimmed with a small dot** — that platform's MCP is not connected; hover it for the reason. Check the MCP entry and the credential name in DSH, then restart DSH. The other platform keeps working.
- **You asked for an image and nothing happened** — check the image mode first: on Off the plugin injects nothing. Then the budget: Auto stops above the cap.
- **The image arrived but "Recent" is empty** — press refresh in the panel, or switch away from the tab and back (it refetches the moment it becomes visible). On mori, also confirm the canvas pinned in the panel is the one the agent actually drew on.
- **The expected credits differ from what was charged** — mori prices depend on resolution and quality, and the panel quotes the current parameters; the quote at submit time is the one that counts.
- **No "update available" line** — you are on the latest version. A real failure is written out ("update check failed · reason") with a retry button, never swallowed.
- **Parameters changed after a restart** — they are per conversation: go back to that conversation and the settings are still there; the home screen edits the global default.
- **You want no prompt injection at all** — set the mode to Off for that conversation; it behaves as if the plugin were not installed.
