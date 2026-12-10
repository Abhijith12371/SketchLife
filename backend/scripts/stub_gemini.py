"""Local stand-in for the Gemini REST API, for integration-testing the AI code
path without a key. It returns canned answers (the pendulum example); it is NOT
an AI and must never be used to present results as real model output.

    python scripts/stub_gemini.py            # listens on :8090
    GEMINI_API_KEY=stub GEMINI_BASE_URL=http://127.0.0.1:8090/v1beta uvicorn app.main:app
"""

import json
from pathlib import Path

import uvicorn
from fastapi import FastAPI, Request

ROOT = Path(__file__).resolve().parents[2]
EX = next(e for e in json.loads((ROOT / "shared" / "examples.json").read_text(encoding="utf-8"))["examples"] if e["id"] == "pendulum")

ANALYSIS = {
    "summary": "[stub] A ball hanging from a ceiling hook by a rod: a pendulum.",
    "intendedSimulation": "physics", "confidence": 0.9, "supported": True,
    "objects": [{"id": o["id"], "label": o.get("label", o["id"]), "kind": o["type"], "position": o["position"], "confidence": 0.9} for o in EX["config"]["objects"]],
    "relationships": [{"from": c["from"], "to": c["to"], "kind": c["type"]} for c in EX["config"]["connections"]],
    "annotations": ["[stub] '2 kg' next to the ball"], "ambiguities": [],
}

STUB_CODE = {
    "title": "[stub] Bouncing balls (AI-written code)",
    "description": "Balls bouncing in a box, written as code.",
    "explanation": "[stub] Each ball accelerates downward and bounces off the walls, losing some energy.",
    "assumptions": ["[stub] canned code from the local stub, not a real model"],
    "controls": [{"key": "gravity", "label": "Gravity", "unit": "px/s²", "min": 0, "max": 2000, "step": 10, "value": 600},
                 {"key": "bounce", "label": "Bounciness", "min": 0.1, "max": 1, "step": 0.01, "value": 0.85}],
    "code": (
        "function setup(p, W, H) { var balls = []; for (var i = 0; i < 6; i++) balls.push({x: 100 + i * 110, y: 80 + i * 30, vx: 120 - i * 40, vy: 0, r: 14 + i * 3}); return {balls: balls}; }\n"
        "function update(s, dt, p) { s.balls.forEach(function (b) { b.vy += p.gravity * dt; b.x += b.vx * dt; b.y += b.vy * dt;"
        " if (b.y > 580 - b.r) { b.y = 580 - b.r; b.vy *= -p.bounce; } if (b.x < b.r || b.x > 800 - b.r) { b.vx *= -1; b.x = Math.max(b.r, Math.min(800 - b.r, b.x)); } }); }\n"
        "function draw(ctx, s, p, W, H) { ctx.fillStyle = '#0b0c11'; ctx.fillRect(0, 0, W, H); var c = ['#22d3ee','#a78bfa','#fbbf24','#34d399','#fb7185','#60a5fa'];"
        " s.balls.forEach(function (b, i) { ctx.fillStyle = c[i]; ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, 6.283); ctx.fill(); });"
        " ctx.fillStyle = '#e5e7eb'; ctx.font = '16px sans-serif'; ctx.fillText('[stub] AI-written code in the sandbox', 20, 30); }\n"
        "function readouts(s, p) { var b = s.balls[0]; return {'Ball 1 height (px)': 580 - b.y, 'Ball 1 speed (px/s)': Math.hypot(b.vx, b.vy)}; }"
    ),
}

app = FastAPI()


@app.post("/v1beta/models/{model}")
async def generate(model: str, request: Request):
    body = await request.json()
    prompt = body["contents"][-1]["parts"][0]["text"]
    if prompt.startswith("Analyze the sketch"):
        out = ANALYSIS
    elif prompt.startswith("Build the simulation"):
        out = dict(EX["config"], title="[stub] Pendulum", source=None)
    elif prompt.startswith("EXPERIMENTAL CODE MODE"):
        out = dict(STUB_CODE)
        user = prompt.split("<<<", 1)[-1].split(">>>", 1)[0]
        if "endless" in user:
            out["title"] = "[stub] Endless loop"
            out["code"] = STUB_CODE["code"].replace("function update(s, dt, p) {", "function update(s, dt, p) { while (true) {}")
        elif "network" in user:
            out["title"] = "[stub] Network attempt"
            out["code"] = STUB_CODE["code"].replace("function setup(p, W, H) {", "function setup(p, W, H) { fetch('https://example.com/steal');")
    elif prompt.startswith("There is no drawing") and "lava lamp" in prompt:
        out = {"version": 1, "title": "[stub] Lava lamp", "simulationType": "unsupported", "objects": [], "connections": [],
               "explanation": "[stub] Fluid convection with blobs cannot be described by the built-in models."}
    elif prompt.startswith("There is no drawing"):
        out = dict(EX["config"], title="[stub] Pendulum from text", source=None)
    elif prompt.startswith("Modify"):
        out = {"operations": [{"op": "set_parameter", "key": "gravity", "value": 3.71}], "summary": "[stub] Set gravity to Mars (3.71 m/s²)."}
    else:
        out = {"answer": "[stub] The period depends on the rod length and gravity."}
    return {"candidates": [{"content": {"parts": [{"text": json.dumps(out)}]}, "finishReason": "STOP"}]}


if __name__ == "__main__":
    uvicorn.run(app, port=8090)
