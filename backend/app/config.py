"""Runtime settings, read only from environment variables (optionally a .env file).

API keys are never sent to the browser and never logged.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BACKEND_DIR.parent

load_dotenv(BACKEND_DIR / ".env")


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except ValueError:
        return default


def _float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, default))
    except ValueError:
        return default


@dataclass(frozen=True)
class Settings:
    gemini_api_key: str | None = field(default_factory=lambda: (os.getenv("GEMINI_API_KEY") or "").strip() or None)
    gemini_model: str = field(default_factory=lambda: os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip())
    gemini_base_url: str = field(default_factory=lambda: os.getenv("GEMINI_BASE_URL", "https://generativelanguage.googleapis.com/v1beta").rstrip("/"))
    gemini_timeout_s: float = field(default_factory=lambda: _float("GEMINI_TIMEOUT_SECONDS", 45.0))
    cors_origins: list[str] = field(default_factory=lambda: [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",") if o.strip()])
    rate_limit_per_minute: int = field(default_factory=lambda: _int("RATE_LIMIT_PER_MINUTE", 20))
    max_image_bytes: int = field(default_factory=lambda: _int("MAX_IMAGE_BYTES", 8 * 1024 * 1024))
    max_body_bytes: int = field(default_factory=lambda: _int("MAX_BODY_BYTES", 14 * 1024 * 1024))
    examples_path: Path = field(default_factory=lambda: Path(os.getenv("EXAMPLES_PATH", str(ROOT_DIR / "shared" / "examples.json"))))
    frontend_dist: Path = field(default_factory=lambda: Path(os.getenv("FRONTEND_DIST", str(ROOT_DIR / "frontend" / "dist"))))

    @property
    def ai_available(self) -> bool:
        return bool(self.gemini_api_key)


def get_settings() -> Settings:
    return Settings()
