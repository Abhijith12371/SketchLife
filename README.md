# Sketch2Life

**Draw it. Imagine it. Bring it to life.**

Sketch2Life turns hand-drawn sketches into interactive scientific simulations. Draw a pendulum, a solar system or a light-bulb circuit, photograph one from a notebook, or simply **describe it in words**. A multimodal AI reads the drawing and works out what you meant. It produces a validated, structured description, and a real simulation engine runs it. You can drag objects, change gravity or mass, watch live charts and ask "what if?".

---

## Contents

- [Problem](#problem)
- [Solution](#solution)
- [Features](#features)
- [Architecture](#architecture)
- [AI workflow](#ai-workflow)
- [Safety: formulas and experimental code](#safety-formulas-and-experimental-code)
- [Tech stack and model provider](#tech-stack-and-model-provider)
- [Installation](#installation)
- [Environment variables](#environment-variables)
- [Example inputs and outputs](#example-inputs-and-outputs)
- [Testing and results](#testing-and-results)
- [Limitations](#limitations)
- [Future improvements](#future-improvements)
- [Credits and AI-assistance disclosure](#credits-and-ai-assistance-disclosure)

Also see [DEVPOST.md](DEVPOST.md), [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md) and [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md).

## Problem

Students sketch physics problems, circuits and food chains on paper all the time, but a drawing is static. It can't show that a longer pendulum swings more slowly, or that a second bulb in parallel draws twice the current. Simulation tools exist, but they ask you to rebuild the idea in an unfamiliar editor. The intuitive step (draw it, then watch it happen) is missing.

## Solution

Sketch2Life connects the two. The drawing itself is the input. Its geometry (where the ball is, how long the string is, which way the arrow points) and its handwritten labels ("2 kg", "6V", "k = 20 N/m") determine the simulation. Nothing is a canned animation.

The AI never writes code. It returns a JSON configuration that must pass a strict schema, on the server with Pydantic and again in the browser with Zod. That configuration drives purpose-built engines: Matter.js rigid bodies, an N-body integrator, a nodal circuit solver, a gear-train solver and a Lotka–Volterra model.

## Features

**Input**
- Fabric.js drawing canvas with these tools: pencil, eraser, line, arrow, circle, rectangle, triangle and text labels. It also has colour and stroke width, undo/redo, clear, zoom (Ctrl+scroll), a dot grid, and touch/stylus support.
- Image upload (PNG/JPEG/WebP/GIF/BMP, downscaled in the browser) and camera capture via `getUserMedia`, with a native capture fallback.
- An optional text hint alongside a drawing ("the ball is thrown at 15 m/s").
- **Describe mode (text → simulation).** Switch the sketch panel from *Draw* to *Describe* and type a scene: "a 2 kg pendulum 1.5 m long on the Moon", "fire a cannonball at 20 m/s from a 15 m cliff", "three bulbs in parallel with a 9 V battery", "wolves eat deer and deer eat grass". The numbers and units you write become the simulation, and the scene is also **drawn onto the canvas** as an editable sketch. You can then change it and press Bring to Life like any drawing. There are 12 starter phrases, a box on the landing page, and deep links (`#/app?describe=...`).

**Understanding**
- Six progress stages, each tied to real work: Analyzing your sketch → Identifying objects → Understanding relationships → Building simulation configuration → Validating simulation → Bringing your drawing to life.
- The panel shows recognized objects with confidence, assumptions and ambiguities.
- When confidence is low, the app asks a clarification question before building.
- Unsupported drawings get a helpful explanation and suggestions rather than a fake simulation.

**Simulations**

| Category | What works |
|---|---|
| Physics | Falling, bouncing, pendulums (rods/ropes), spring–mass, projectiles, inclined planes with friction, collisions, motors |
| Space | Stars, planets and moons with N-body gravity, automatic circular orbits, collisions/merging, measured vs Kepler period |
| Circuits | Batteries, bulbs, resistors and switches in any series/parallel topology (nodal analysis), bulb brightness, short-circuit warning |
| Mechanical | Gear trains, belts, pulleys, axles, speed ratios, direction, jam detection |
| Ecosystems | Food chains with producers, herbivores and carnivores (generalized Lotka–Volterra), extinctions |
| **Any system (custom)** | Anything that changes over time and can be written as formulas: braking cars, rockets burning fuel, a cooling cup of coffee, a seesaw, an epidemic, charging capacitors, chemical reactions, the water cycle as stocks and flows. The AI writes a small **model** (variables with rates of change, constants that become sliders, derived values, events, and shapes whose position comes from formulas); Sketch2Life integrates it with RK4 and draws it. No code is run: formulas use a tiny, whitelisted math language. |
| **Experimental: AI-written code** | For what even a custom model can't express, the AI can write JavaScript. It is opt-in, clearly labelled, runs only inside an isolated sandbox, and can't be saved or shared. Needs an API key. See [Safety](#safety-formulas-and-experimental-code). |

**Interaction**
- Play/pause, restart, 0.25×–4× speed, fullscreen, and drag objects (orbits re-circularize on release). Click a switch to toggle it.
- Properties sidebar: world parameters (gravity, air resistance, friction, G multiplier, motor rpm, carrying capacity…) and per-object properties (mass, bounciness, velocity, voltage, resistance…).
- Live Recharts graphs: height, speed and energy; orbital distance; current and power; rpm; populations.
- **Modify with AI**: "add a second planet", "connect another bulb". The AI returns *edit operations* that are applied to the existing configuration, not a regenerated one.
- **Learn** tab: explanation, principles with formulas, live predictions computed from the current numbers (pendulum period, range, Kepler period, currents…), suggested experiments, and **What if…?** scenarios that apply real edits. Every simulation is labelled as an educational, approximate or precise model.

**Saving and sharing**
- Save creations to `localStorage`.
- Export the config (JSON) plus the sketch (PNG).
- Share links that carry a compressed, validated config in the URL.

**Bring your own key.** Click the **Demo** / **AI** badge in the top bar to paste your own Gemini API key. The app checks it with Google first, then keeps it in your browser only: for the tab by default, or on the device if you tick *Remember*. It's sent with your AI requests in an `X-Gemini-Key` header; the server uses it for that request only, and never stores, logs or returns it. A deployment with no server key can therefore still offer every AI feature to visitors who bring a key.

**Demo mode.** Without an API key the app is fully usable. A built-in **offline geometric analyzer** reads clean, labelled vector drawings: it detects shapes, attaches labels, reads units and infers connections. An **offline text parser** handles Describe mode: it classifies the scene, reads values with units (kg, m, m/s, °, N/m, V, Ω, rpm, teeth, μ, Moon/Mars gravity) and lays the scene out. Anything it had to guess is listed under Assumptions. All 15 examples load instantly. The top bar always shows **AI · model** or **Demo**.

## Architecture

```
┌──────────────────────────── Browser (React + Vite + TS) ────────────────────────────┐
│                                                                                      │
│  Fabric.js canvas ──► primitives (circle/rect/line/arrow/path/text) + PNG export     │
│        │                                                                             │
│        ▼                                    ┌─────────────────────────────┐          │
│  Pipeline (zustand store) ── AI on? ──yes──►│  /api/analyze-sketch        │          │
│        │  6 real stages                     │  /api/generate-simulation   │──┐       │
│        │                         no / error │  /api/text-to-simulation    │  │       │
│        │                                    │  /api/modify-simulation     │  │       │
│        ▼                                    │  /api/explain-simulation    │  │       │
│  Offline geometric analyzer / text parser   └─────────────────────────────┘  │       │
│        │                                                                     │       │
│        ▼                                                                     │       │
│  Zod validation + repair + 30-step dry run ◄─────────── validated JSON ──────┘       │
│        │                                                                             │
│        ▼                                                                             │
│  Engine factory ─► Physics (Matter.js) │ Orbital (leapfrog N-body) │ Circuit (MNA)   │
│                    Mechanical (gear graph) │ Ecosystem (RK4 Lotka–Volterra)          │
│        │                                                                             │
│        ▼                                                                             │
│  Canvas renderer · Properties · Charts (Recharts) · Learn / What-If · Save / Share  │
└──────────────────────────────────────────────────────────────────────────────────────┘

┌──────────────────────── FastAPI backend (Python) ────────────────────────┐
│ CORS · body-size limit · per-IP token-bucket rate limit                   │
│ Pillow image validation (type, size, decode, blank/blurry detection)      │
│ Input sanitization (control/bidi chars, prompt delimiting)                │
│ Gemini REST client: JSON mode, timeout, 5xx retry, 429 mapping,           │
│   Pydantic validation with one corrective retry                           │
│ Operation applier (modify) · config repair · examples                     │
└───────────────────────────────────────────────────────────────────────────┘
          shared/examples.json ── single source for both sides
```

Key files:
- `frontend/src/lib/schema.ts` — the contract (Zod).
- `backend/app/schemas.py` — the Pydantic mirror.
- `frontend/src/lib/sketch/` — canvas controller, stroke recognition and the offline analyzer.
- `frontend/src/lib/sim/` — the engines.
- `frontend/src/lib/knowledge.ts` — principles and predictions.
- `backend/app/` — the API.

## AI workflow

1. **Capture.** The canvas is exported as an 800×600 PNG. Every stroke is also converted to a geometric primitive (circle centre/radius, line endpoints, arrow direction, text position), so the model gets both pixels and exact geometry.
2. **Analyze** (`/api/analyze-sketch`). Gemini receives the image and a compact stroke list, with the user's description delimited as data. It returns a `SketchAnalysis`:
   - recognized objects with positions and confidence, and handwritten text it read;
   - relationships ("rod from ceiling to bob");
   - the intended simulation type and whether it is supported;
   - ambiguities, and a clarification question when confidence is below 0.6.
3. **Clarify** (optional). The user answers or chooses "continue with best guess".
4. **Generate** (`/api/generate-simulation`). Gemini returns a `SimulationConfig`: objects, connections, parameters, assumptions, explanation, principles, experiments, What-If operations and recognized objects.
5. **Validate.**
   - Pydantic checks types, enums, bounded finite numbers, id format and list sizes, and drops unknown keys.
   - On failure, the errors go back to the model **once** for a correction; a second failure returns HTTP 502.
   - The config is repaired (duplicate ids, dangling connections) and the fixes are reported.
   - The browser validates again with Zod and dry-runs the engine for 30 steps to catch instability.
6. **Run.** The engine for that `simulationType` is mounted.
7. **Modify** (`/api/modify-simulation`). The model returns a list of operations (`set_parameter`, `update_object`, `add_object`, `add_connection`, …). They are validated and applied to the existing config.
8. **Explain** (`/api/explain-simulation`). Free-form Q&A grounded in the current configuration.
9. **Text → simulation** (`/api/text-to-simulation`). With no drawing, Gemini receives only the delimited description and lays the scene out itself. It must return the same `SimulationConfig` (or `simulationType: "unsupported"` with a reason), and goes through the same Pydantic validation, corrective retry, repair, Zod check and dry run. The browser then draws the config as a sketch (`frontend/src/lib/text/toSketch.ts`).

10. **Custom models.** When none of the five specialised engines fits, the AI returns `simulationType: "custom"` with a `model` (variables, constants, derived values, events, shapes, a stop condition). Every formula is parsed and checked on the server (`backend/app/expr.py`) and again in the browser (`frontend/src/lib/expr.ts`): unknown names, unknown functions, reserved ids and malformed expressions are rejected and sent back for one correction. Modify uses `set_parameter` on constants or `set_model` for structural changes.
11. **Experimental code** (`/api/generate-code-simulation`). Offered only after an "unsupported" answer, or from a link under the Describe box, and only when an API key is configured. The AI returns `{title, explanation, controls, code}`. The server checks the shape (size limit, `setup`/`update`/`draw` defined, sane slider ranges) but never runs the code.

If the AI is unavailable or fails (timeout, 429, invalid output), the app falls back to the offline analyzer or modifier and says so.

## Safety: formulas and experimental code

The brief says the AI must never produce code that is executed. The normal paths keep that rule, and the one exception is explicit, opt-in and sandboxed.

**Custom-model formulas are data, not code.** They are strings in a small language with its own parser: numbers, `+ - * / % ^`, comparisons, `&& || !`, `?:`, and about 25 whitelisted math functions (`sin`, `sqrt`, `clamp`, `lerp`…). Names resolve only to the model's own variables, constants and derived values, plus `t`, `W`, `H`, `pi` and `e`. Lookups use own properties only, so `constructor` or `__proto__` can't reach JavaScript internals. There is no property access, indexing, assignment, strings or function definition, and expressions are limited to 400 characters and 40 levels of nesting. Nothing is passed to `eval` or `Function`. Tests try `alert(1)`, `constructor`, `x.constructor`, `eval(1)`, `__import__('os')` and more, and all are rejected.

**Experimental AI-written code runs only in a sandbox**, built in layers (`frontend/src/lib/sandbox.ts`):
1. an `<iframe sandbox="allow-scripts">` **without** `allow-same-origin`, so it has an opaque origin with no access to the app's page, storage or cookies, and no popups, forms or navigation;
2. a Content-Security-Policy of `default-src 'none'` inside the frame, which blocks every network request;
3. the code runs in a Web Worker drawing on an `OffscreenCanvas` (no DOM at all), with `fetch`, `XMLHttpRequest`, `WebSocket`, `importScripts` and similar removed before it starts;
4. a watchdog terminates the worker if it stops responding for 2.5 s (for example, an endless loop) or throws.

The app accepts only well-formed numeric readouts and short error strings back from the frame, and shows them as text. The UI labels these simulations "Experimental · AI-written code", shows the code, and disables saving and sharing. These protections were checked in a browser: stubbed code that calls `fetch` and code with `while (true) {}` were both stopped, and the rest of the app kept working.

## Tech stack and model provider

- **Frontend:** React 19, Vite 8, TypeScript, Tailwind CSS 4, Framer Motion, Lucide React, Fabric.js 7, Matter.js 0.20, Recharts 3, Zod 4, Zustand, React Router.
- **Backend:** Python 3.10+, FastAPI, Pydantic 2, httpx, Pillow, python-dotenv, Uvicorn.
- **Model provider:** Google **Gemini** via the `generateContent` REST API. The default model is `gemini-3.5-flash-lite` (`gemini-2.5-flash` is no longer offered to new API keys); it can be changed with `GEMINI_MODEL`. Requests use JSON response mode (`responseMimeType: application/json`) and send the key in the `x-goog-api-key` header. The key is never sent to the browser.
- Three.js was listed as optional in the brief and is not used: every simulation here is 2D.

## Installation

Prerequisites: Node.js 20+ and Python 3.10+.

```bash
# 1. backend
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env            # add GEMINI_API_KEY, or leave it empty for demo mode
uvicorn app.main:app --reload --port 8000

# 2. frontend (second terminal)
cd frontend
npm install
npm run dev                      # http://localhost:5173 (proxies /api to :8000)
```

The frontend also works without the backend running: it detects that and runs entirely in demo mode.

**Single-service mode.** Run `npm run build` in `frontend/`, then start the backend. FastAPI serves `frontend/dist` at `/`. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Environment variables

`backend/.env` (see `backend/.env.example`):

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | *(empty)* | Gemini key. Empty means demo mode |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Any Gemini model with image input + JSON output |
| `GEMINI_TIMEOUT_SECONDS` | `45` | Per-request timeout |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Allowed browser origins |
| `RATE_LIMIT_PER_MINUTE` | `20` | AI requests per client IP |
| `MAX_IMAGE_BYTES` | `8388608` | Max decoded image size |
| `MAX_BODY_BYTES` | `14680064` | Max request body |
| `EXAMPLES_PATH`, `FRONTEND_DIST`, `GEMINI_BASE_URL` | repo paths / Google | Overrides for deployment and testing |

## Example inputs and outputs

All fifteen examples are in `shared/examples.json`. Each has a sketch, a prompt, a curated config and its expected behaviour. They run without an API key.

| Example | Sketch | Expected behaviour (✓ = checked by an automated test) |
|---|---|---|
| Simple pendulum | ceiling, string, ball labelled "2 kg" | Swings with T = 2π√(L/g) ≈ 3.17 s for L = 2.5 m; measured within 5% ✓ |
| Bouncing balls | three balls with different bounciness over a floor | Each rebound keeps ≈ e² of the height |
| Projectile | ball + arrow at 45°, "15 m/s" | Parabola landing ≈ 22.9 m away (R = v² sin 2θ / g), within 7% ✓ |
| Spring oscillator | hook, zig-zag spring "k = 20 N/m", 1 kg block | T = 2π√(m/k) ≈ 1.40 s, measured within 5% ✓ |
| Inclined plane | triangle ramp, block, "μ = 0.3" | Slides because tan 26.6° = 0.5 > μ |
| Solar system | Sun, Earth + Moon, Mars, orbit circles | Earth's period matches Kepler within 3%; the Moon stays bound ✓ |
| Light-bulb circuit | 6 V battery, switch, 12 Ω bulb | I = 6 / 12.1 ≈ 0.496 A; opening the switch stops it ✓ |
| Parallel bulbs | battery feeding two bulbs | Both bulbs get ~6 V; battery current is the sum ✓ |
| Gear train | 30 rpm motor gear, two gears and a belted pulley | 30 → −48 → +60 rpm, belt keeps direction ✓ |
| Food chain | grass → rabbit → fox | Populations oscillate and stay positive ✓ |
| Braking distance *(custom)* | dry vs wet road from 25 m/s | Stops at v²/(2μg): 45.5 m dry, 79.6 m wet ✓ |
| Rocket launch *(custom)* | thrust, burning fuel, gravity | Lifts off, burns out, falls back; 5 kN never lifts off ✓ |
| Cooling coffee *(custom)* | Newton's law of cooling | Exponential approach to room temperature ✓ |
| Seesaw *(custom)* | two children, torque balance | Tilts toward the heavier side; balances when m₁d₁ = m₂d₂ ✓ |
| Epidemic *(custom)* | SIR model | S + I + R stays constant; the outbreak peaks and fades ✓ |

**What the offline analyzer does with a fresh drawing.** I drew a circle, an arrow pointing up-right, a horizontal line and the label "ball 3 kg" in the running app. It produced *Projectile motion*: a 3 kg ball launched along the arrow, landing on the drawn ground, with a predicted range and flight time in the Learn tab.

**Gemini outputs.** Most of the project was built without an API key. The AI code path is tested in three ways:
- 51 backend tests with a mocked Gemini HTTP transport. They exercise request building, parsing, validation, retries and error mapping. One of them replays a captured real response (`backend/tests/fixtures/gemini_real_text_pendulum.json`).
- An end-to-end browser run against a local stub of the Gemini REST API (`backend/scripts/stub_gemini.py`, which returns canned answers clearly marked `[stub]`).
- A short set of **real runs with `gemini-3.5-flash-lite`** on 10 December 2026. These were single runs, not a measured study:

| Input | Result |
|---|---|
| Pendulum example sketch → Bring to Life | Analysis: physics, 0.98 confidence, 2 objects; then a working 2 kg pendulum |
| "a 2 kg pendulum 1.5 m long on the Moon" | Physics pendulum with lunar gravity (1.62 m/s²) |
| "a car braking on an icy road from 30 m/s" | A **custom model** (3 sliders, speed and distance variables, a stop event, 7 shapes); its stopping distance matches v²/(2μg) |
| "a lava lamp…" in experimental code mode | ~3.8k characters of JavaScript with heat and viscosity sliders, running in the sandbox |

The first real responses showed problems the mock never could: the text prompt didn't spell out the config shape, the AI code used a variable the sandbox didn't provide, and Google's API often returns 503 "overloaded". All three are fixed (see [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md)). How well the model recognizes **messy or photographed** drawings has still **not** been measured.

## Testing and results

```bash
cd frontend && npm test          # 66 tests (Vitest)
cd backend  && pytest            # 57 tests (pytest, mocked Gemini)
cd frontend && npm run build     # type-check + production build
```

All 123 tests pass. The details, including the edge cases the brief asked about, are in [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md):
- clear, messy and unlabeled sketches;
- empty canvas, blank and blurry photos;
- unsupported topics and ambiguous connections;
- invalid AI JSON, API failures (timeout, 429, 5xx, safety block);
- extreme parameters;
- hostile formulas in custom models, and code-mode contract checks.

## Limitations

- **Real-model accuracy is only spot-checked.** See above: a few clean inputs worked, but there is no measured accuracy on messy sketches or photos. Photos of drawings can only be read by Gemini; demo mode asks you to trace over a photo instead.
- **The offline text parser is pattern-based.** It understands the scene types listed above and common phrasings. It handles one scene per description, uses the first matching values, and can't follow complex sentences ("the second ball is twice as heavy as the first"). Gemini is needed for free-form descriptions.
- **The offline analyzer is a heuristic.** It works best with clean shapes and text labels made with the text tool. Freehand handwriting isn't read offline. Overlapping or very messy drawings may be misread; it reports lowered confidence and ambiguities when that happens.
- **These are educational models.**
  - Orbits use screen-scaled units, not real astronomical ones.
  - Circuits are DC with ideal wires; bulbs are ohmic, with no temperature-dependent resistance.
  - Ropes behave as rigid rods.
  - Ecosystems are well-mixed population equations; the wandering animals are only a visualization.
- **Custom models need the AI** to be written from a new description. Offline, the five custom examples work, but the offline text parser and sketch analyzer only produce the five specialised types.
- **Custom models are 2D and formula-based.** They suit systems described by a few changing quantities. Fluids, fields, 3D and many interacting particles are out of reach; those are what the experimental code mode is for.
- **Experimental code is unchecked science.** The sandbox stops it from doing harm, but it can't make it correct. It needs a browser with `OffscreenCanvas` (current Chrome, Edge, Firefox and Safari 16.4+). It can't be saved, shared or modified by follow-up instructions.
- Custom models and generated code were spot-checked with real Gemini (one braking model, one lava lamp), not measured at scale. Results vary between runs: two runs of the same braking description chose different ice friction values.
- The rate limiter is in-memory, so it is per process.
- Share links hold the config and vector strokes, but not uploaded photos.

## Future improvements

- Measure Gemini recognition accuracy on a labelled set of real notebook photos.
- Turn photos into vector strokes so demo mode can handle them.
- Let the offline text parser build simple custom models (e.g. "exponential growth", "cooling").
- Save and share code simulations after a review step.
- Dedicated AC circuit and optics (ray tracing) engines.
- Collaborative classroom mode, and a teacher gallery of shared sketches.
- 3D views with Three.js for orbital mechanics.

## Credits and AI-assistance disclosure

- Libraries: React, Vite, Tailwind CSS, Framer Motion, Lucide, Fabric.js, Matter.js (+ poly-decomp), Recharts, Zod, Zustand, FastAPI, Pydantic, httpx, Pillow.
- Fonts: Inter, JetBrains Mono, Caveat (Google Fonts).
- At runtime, sketch analysis uses Google Gemini when a key is configured.
- **AI assistance:** this project was built with substantial help from an AI coding assistant (Claude, by Anthropic). It wrote the code, tests and documentation under the author's direction. The author's specification defined the product, features and constraints.
