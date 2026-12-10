# Sketch2Life — Draw it. Imagine it. Bring it to life.

## Inspiration

Every physics notebook is full of pendulums, ramps and circuits that never move. Simulation tools exist, but they make you rebuild the idea in an unfamiliar editor, so most students never get from "I drew it" to "I watched it happen". With multimodal AI, a computer can now read a messy sketch. We wanted the drawing itself to be the interface.

## What it does

You draw (or photograph) a science idea and press **Bring to Life**, or just describe it in words ("fire a cannonball at 20 m/s from a 15 m cliff") and the scene is built and drawn for you.
- Sketch2Life recognizes the objects, reads handwritten labels like "2 kg" or "6V", and works out how things connect. It then builds an interactive simulation that depends on the drawing: string length sets the period, arrow direction sets the launch.
- It supports rigid-body physics (pendulums, springs, projectiles, ramps, collisions), planets and moons, series and parallel circuits, gear trains, and food chains.
- For **anything else that changes over time** (a braking car, a rocket burning fuel, cooling coffee, a seesaw, an epidemic) the AI writes a small *model*: variables with rates of change, sliders, events and shapes driven by formulas. Sketch2Life integrates and draws it.
- For what even that can't express, there is an opt-in **experimental mode** where the AI writes JavaScript that runs only in a locked-down sandbox.
- You can drag objects, change gravity, mass, friction, voltage or motor speed, and watch live charts.
- You can ask the AI to modify the simulation ("connect another bulb") or try **What if…?** scenarios.
- Each simulation explains its principles, with formulas and live predictions computed from your numbers.
- It is honest about assumptions and ambiguities, asks for clarification when unsure, and explains why when a drawing isn't supported.

## How we built it

- **Frontend:** React + TypeScript + Vite and Tailwind.
  - Fabric.js for the drawing canvas.
  - Matter.js for rigid bodies, plus our own engines: a leapfrog N-body integrator, a nodal-analysis circuit solver, a gear-graph solver and an RK4 Lotka–Volterra model.
  - Recharts for live graphs and Framer Motion for the UI.
- **Backend:** FastAPI calls **Google Gemini** with the sketch image *and* an extracted list of vector strokes. That combines semantic understanding with exact geometry.
- **The key design decision:** the model never writes code. It returns JSON that must pass a strict schema, Pydantic on the server and Zod in the browser, with bounded finite numbers and known object types.
  - Invalid output is sent back to the model once with the validation errors.
  - The browser dry-runs the engine before showing it.
  - Edits come back as small operations applied to the existing config.
  - Custom models use formulas in a tiny, whitelisted math language with its own parser (TypeScript and Python twins). It has no `eval`, property access or strings, so formulas stay data.
  - Experimental AI-written code runs in a sandboxed iframe with no same-origin access, a `default-src 'none'` CSP, a Web Worker on an OffscreenCanvas, and a watchdog that kills endless loops.
- An **offline geometric analyzer** gives the app a real demo mode with no API key. It recognizes strokes and attaches labels, so it still turns your actual drawing into a simulation.
- **Text → simulation** uses the same contract. Gemini (or an offline unit-aware parser in demo mode) returns a validated config. A renderer then draws that config back as a hand-drawn sketch, so text and drawings share one editable workflow.

## Challenges we ran into

- **Units.** Matter.js measures velocity per 16.7 ms tick and gravity with a hidden scale. We had to derive exact conversions before the pendulum and spring periods matched textbook formulas within 5%.
- **Circuits from drawings.** A sketch has no notion of terminals. We defined a terminal convention and union-find node merging so any series/parallel topology solves correctly.
- **Keeping moons in orbit.** A drawn moon is often outside its planet's Hill sphere. The analyzer adjusts the mass and reports it as an assumption.
- **Generality without giving up safety.** "Simulate anything" pulls toward letting the model write code. We split it: a formula language that covers most systems while staying data, and a clearly labelled, isolated code mode for the rest.
- **Honesty under failure.** Timeouts, rate limits, safety blocks and malformed JSON all needed distinct, helpful outcomes rather than a spinner or a fake animation.

## Accomplishments we're proud of

- The drawing really matters: move the ball, lengthen the string or turn the arrow, and the simulation changes.
- 117 automated tests, including physics accuracy against textbook formulas, adversarial AI responses, hostile formulas, blank or blurry photos, and prompt injection.
- A demo mode that is genuinely useful, not a slideshow.

## What we learned

- Structured output plus strict validation is what makes LLM features dependable. Retrying with the actual validation errors fixes most bad responses.
- Giving a multimodal model both pixels and vector geometry is far more precise than pixels alone.

## What's next

- Measure recognition accuracy on a dataset of real notebook photos. We only had API access at the very end, so real runs are spot checks so far.
- Let the offline parser build simple custom models; dedicated optics and AC circuit engines.
- Classroom sharing, and 3D orbital views.

## Built with

React · TypeScript · Vite · Tailwind CSS · Framer Motion · Fabric.js · Matter.js · Recharts · Zod · Zustand · Python · FastAPI · Pydantic · Pillow · Google Gemini

*Built with substantial assistance from an AI coding assistant (Claude by Anthropic); see the README's disclosure.*
