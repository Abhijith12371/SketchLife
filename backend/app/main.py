"""Sketch2Life API.

Endpoints
  GET  /api/health               service + AI availability
  GET  /api/examples             curated example sketches and configs
  POST /api/analyze-sketch       image + strokes -> SketchAnalysis (Gemini)
  POST /api/generate-simulation  analysis -> validated SimulationConfig (Gemini)
  POST /api/modify-simulation    config + instruction -> edited config (Gemini, as operations)
  POST /api/explain-simulation   config + question -> answer (Gemini)

The AI only ever returns JSON that is validated with Pydantic here and with
Zod in the browser. Nothing the model returns is executed.
"""

from __future__ import annotations

import json
import logging
from functools import lru_cache
from typing import Annotated, Any

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field

from . import __version__
from .config import Settings, get_settings
from .gemini import KEY_RE, USER_KEY, AIError, AIInvalidResponse, GeminiClient, RateLimited
from .images import ImageError, ImageInfo, decode_data_url
from .modify import apply_operations
from .prompts import ANALYZE, CODE, EXPLAIN, GENERATE, MODIFY, TEXT, as_json
from .ratelimit import RateLimiter
from .sanitize import clean_text, describe_primitives
from .schemas import CodeSimulation, ExplainResponseModel, ModifyResponseModel, SimulationConfig, SketchAnalysis, dump, repair_config

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("sketch2life")


# ------------------------------------------------------------------ requests


class SketchInput(BaseModel):
    model_config = ConfigDict(extra="ignore")
    image: str | None = Field(default=None, max_length=16 * 1024 * 1024)
    primitives: Annotated[list[dict[str, Any]], Field(max_length=600)] = Field(default_factory=list)
    prompt: str = Field(default="", max_length=2000)


class GenerateRequest(SketchInput):
    analysis: SketchAnalysis
    clarification: str | None = Field(default=None, max_length=1000)


class TextRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    text: str = Field(min_length=1, max_length=1000)


class ModifyRequest(BaseModel):
    config: SimulationConfig
    instruction: str = Field(min_length=1, max_length=1000)
    selected: str | None = Field(default=None, max_length=40)


class ExplainRequest(BaseModel):
    config: SimulationConfig
    question: str = Field(min_length=1, max_length=1000)


# ------------------------------------------------------------------ app


def create_app(settings: Settings | None = None, gemini: GeminiClient | None = None) -> FastAPI:
    settings = settings or get_settings()
    gemini = gemini or GeminiClient(settings)
    limiter = RateLimiter(settings.rate_limit_per_minute)

    app = FastAPI(title="Sketch2Life API", version=__version__, docs_url="/api/docs", openapi_url="/api/openapi.json")
    app.state.settings = settings
    app.state.gemini = gemini

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
        max_age=600,
    )

    @app.middleware("http")
    async def limit_body(request: Request, call_next):
        length = request.headers.get("content-length")
        if length and length.isdigit() and int(length) > settings.max_body_bytes:
            return JSONResponse({"detail": "The request is too large."}, status_code=413)
        return await call_next(request)

    @app.exception_handler(AIError)
    async def ai_error(_: Request, exc: AIError):
        headers = {"Retry-After": str(exc.retry_after)} if isinstance(exc, RateLimited) else None
        return JSONResponse({"detail": str(exc)}, status_code=exc.status, headers=headers)

    @app.exception_handler(ImageError)
    async def image_error(_: Request, exc: ImageError):
        return JSONResponse({"detail": str(exc)}, status_code=422)

    async def user_key(request: Request) -> None:
        """Use the visitor's own Gemini key for this request, if they sent one."""
        key = request.headers.get("x-gemini-key", "").strip()
        if not key:
            return
        if not KEY_RE.match(key):
            raise HTTPException(400, "That doesn't look like a Gemini API key.")
        USER_KEY.set(key)

    # async dependency: runs in the request's own task, so the context variable
    # is visible to the route and never leaks into other requests
    ai = [Depends(limiter), Depends(user_key)]

    # -------------------------------------------------------------- helpers

    def image_part(data_url: str | None) -> tuple[list[dict[str, Any]], ImageInfo | None]:
        if not data_url:
            return [], None
        info = decode_data_url(data_url, settings.max_image_bytes)
        return [{"inline_data": {"mime_type": info.mime, "data": info.b64}}], info

    def has_strokes(prims: list[dict[str, Any]]) -> bool:
        return any(isinstance(p, dict) and p.get("kind") not in (None, "image") for p in prims)

    # -------------------------------------------------------------- routes

    @app.get("/api/health")
    async def health():
        return {
            "status": "ok",
            "aiAvailable": gemini.available,
            "model": settings.gemini_model,
            "userKeys": True,  # visitors may bring their own Gemini key
            "version": __version__,
        }

    @app.post("/api/verify-key", dependencies=[Depends(limiter)])
    async def verify_key(request: Request):
        key = request.headers.get("x-gemini-key", "").strip()
        if not KEY_RE.match(key):
            return {"ok": False, "error": "That doesn't look like a Gemini API key."}
        error = await gemini.verify_key(key)
        return {"ok": error is None, "error": error, "model": settings.gemini_model}

    @app.get("/api/examples")
    async def examples():
        return load_examples(str(settings.examples_path))

    @app.post("/api/analyze-sketch", dependencies=ai)
    async def analyze_sketch(req: SketchInput):
        img_parts, info = image_part(req.image)
        if not img_parts and not has_strokes(req.primitives):
            raise ImageError("The canvas is empty. Draw something or upload a photo first.")
        if info and info.blank and not has_strokes(req.primitives):
            raise ImageError("The image looks blank. Try a clearer, well-lit photo of the drawing.")
        notes = info.notes() if info else ["no image (strokes only)"]
        text = ANALYZE.format(
            prompt=clean_text(req.prompt, 500),
            strokes=describe_primitives(req.primitives),
            image_notes="; ".join(notes) or "ok",
        )
        analysis = await gemini.generate_model(SketchAnalysis, [{"text": text}, *img_parts])
        if info and info.blurry:
            analysis.ambiguities.insert(0, "The photo is blurry, so some details may have been misread.")
            analysis.ambiguities = analysis.ambiguities[:20]
        log.info("analyze: %s (%.2f), %d objects", analysis.intendedSimulation, analysis.confidence, len(analysis.objects))
        return {"analysis": dump(analysis), "image": {"blurry": info.blurry, "sharpness": info.sharpness} if info else None}

    @app.post("/api/generate-simulation", dependencies=ai)
    async def generate_simulation(req: GenerateRequest):
        img_parts, _ = image_part(req.image)
        text = GENERATE.format(
            prompt=clean_text(req.prompt, 500),
            clarification=clean_text(req.clarification, 300),
            analysis=as_json(dump(req.analysis)),
            strokes=describe_primitives(req.primitives),
        )
        cfg = await gemini.generate_model(SimulationConfig, [{"text": text}, *img_parts])
        repaired, errors, fixes = repair_config(cfg)
        if repaired is None:
            raise AIInvalidResponse("The AI configuration was unusable: " + "; ".join(errors))
        repaired = repaired.model_copy(update={"source": "gemini"})
        log.info("generate: %s, %d objects, %d connections, %d fixes", repaired.simulationType, len(repaired.objects), len(repaired.connections), len(fixes))
        return {"config": dump(repaired), "fixes": fixes}

    @app.post("/api/text-to-simulation", dependencies=ai)
    async def text_to_simulation(req: TextRequest):
        prompt = clean_text(req.text, 1000)
        if len(prompt.strip()) < 3:
            raise HTTPException(422, 'Describe what you want to simulate, for example "a 2 kg pendulum on the Moon".')
        cfg = await gemini.generate_model(SimulationConfig, [{"text": TEXT.format(prompt=prompt)}])
        repaired, errors, fixes = repair_config(cfg)
        if repaired is None:
            raise AIInvalidResponse("The AI configuration was unusable: " + "; ".join(errors))
        repaired = repaired.model_copy(update={"source": "gemini"})
        log.info("text: %s, %d objects, %d fixes", repaired.simulationType, len(repaired.objects), len(fixes))
        return {"config": dump(repaired), "fixes": fixes}

    @app.post("/api/generate-code-simulation", dependencies=ai)
    async def generate_code_simulation(req: TextRequest):
        """Experimental: the AI writes JavaScript. Returned as untrusted text; the
        browser runs it only in a sandboxed iframe + worker (see frontend/src/lib/sandbox.ts)."""
        prompt = clean_text(req.text, 1000)
        if len(prompt.strip()) < 3:
            raise HTTPException(422, "Describe the simulation you want the AI to write.")
        sim = await gemini.generate_model(CodeSimulation, [{"text": CODE.format(prompt=prompt)}])
        log.info("code: %s, %d chars, %d controls", sim.title, len(sim.code), len(sim.controls))
        return {"simulation": dump(sim), "experimental": True}

    @app.post("/api/modify-simulation", dependencies=ai)
    async def modify_simulation(req: ModifyRequest):
        text = MODIFY.format(
            instruction=clean_text(req.instruction, 300),
            selected=clean_text(req.selected, 40) or "(none)",
            config=as_json(dump(req.config)),
        )
        result = await gemini.generate_model(ModifyResponseModel, [{"text": text}])
        try:
            updated, notes = apply_operations(req.config, result.operations)
        except ValueError as e:  # pydantic ValidationError subclasses ValueError
            raise AIInvalidResponse("The requested change would produce an invalid simulation.") from e
        repaired, errors, fixes = repair_config(updated)
        if repaired is None:
            raise AIInvalidResponse("The change removed everything from the simulation: " + "; ".join(errors))
        return {
            "config": dump(repaired),
            "operations": [dump(o) for o in result.operations],
            "summary": result.summary,
            "notes": notes + fixes,
        }

    @app.post("/api/explain-simulation", dependencies=ai)
    async def explain_simulation(req: ExplainRequest):
        text = EXPLAIN.format(question=clean_text(req.question, 300), config=as_json(dump(req.config)))
        result = await gemini.generate_model(ExplainResponseModel, [{"text": text}], temperature=0.4)
        return {"answer": result.answer}

    # serve the built frontend for single-service deployments
    if settings.frontend_dist.is_dir() and (settings.frontend_dist / "index.html").exists():
        app.mount("/", StaticFiles(directory=settings.frontend_dist, html=True), name="frontend")

    return app


@lru_cache(maxsize=4)
def load_examples(path: str) -> dict[str, Any]:
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    # validate on load so a broken examples file fails loudly
    for ex in data.get("examples", []):
        SimulationConfig.model_validate(ex["config"])
    return data


app = create_app()
