# 90-second demo script

**Setup:** desktop browser at full screen, backend running *with* a Gemini key (the top bar shows "AI · gemini-3.5-flash-lite"), paper sketch of a pendulum ready for the camera. Have a demo-mode fallback ready (examples always work without a key).

| Time | On screen | Voice-over |
|---|---|---|
| 0:00–0:08 | Landing page; drag the before/after slider over the pendulum | "This is Sketch2Life. You draw a science idea, and it becomes a live simulation you can play with." |
| 0:08–0:22 | Open the app. Draw a ceiling line, a string, a ball; text tool: "2 kg" | "No editor to learn: I just sketch a pendulum the way I would in my notebook, and label the mass." |
| 0:22–0:35 | Click **Bring to Life**; the six stages tick through; the pendulum appears swinging | "Gemini reads the drawing: the objects, my handwriting, how they're connected. It returns a JSON description, never code. That's validated against a strict schema, then a real physics engine runs it." |
| 0:35–0:47 | AI tab: recognized objects, confidence, assumptions. Learn tab: T = 2π√(L/g) with the live prediction | "It shows what it recognized and what it assumed, and explains the science with the actual numbers from my drawing." |
| 0:47–0:58 | Gravity slider → Moon; drag the bob; Charts tab showing the energy curves | "Everything is live. Moon gravity, it swings more slowly. I can grab the bob and watch kinetic and potential energy trade places." |
| 0:58–1:05 | Modify with AI: "add a second pendulum twice as long" | "And I can talk to it. It edits the existing simulation instead of starting over." |
| 1:05–1:10 | Switch to **Describe**, type "Earth and Mars orbiting the Sun", press Create | "Don't feel like drawing? Just say it, and it builds the scene and draws it for you." |
| 1:10–1:22 | Examples → *Any system* → Rocket launch; drag the thrust slider down | "Beyond physics, circuits, orbits, gears and food chains, the AI can describe almost any system as formulas. Here's a rocket burning fuel. Too little thrust, and it never leaves the pad." |
| 1:22–1:30 | Share link copied toast; back to the hero | "Save it, share it, or snap a photo of your homework. Sketch2Life: draw it, imagine it, bring it to life." |

**If the live AI call is slow or fails:**
- The app falls back to the offline analyzer and says so. Mention it: "even without the AI, the built-in geometric analyzer still reads clean drawings."
- Or load the pendulum example from **Examples**.

**Optional (only with a real key, and only if it worked in rehearsal):** describe something unusual, such as "a lava lamp". If it's unsupported, click **Let the AI write it as code (experimental)** and point at the amber label and the sandbox line in the footer. Don't rely on this live: AI-written code can fail, and the sandbox will (correctly) stop it.

**Do not** present stubbed or offline output as Gemini output in the video. The source chip on the simulation header shows which one produced it.
