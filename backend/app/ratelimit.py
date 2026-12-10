"""Simple in-memory token-bucket rate limiter per client IP.

Good enough for a single-process deployment; put a shared limiter (e.g. Redis)
in front for multi-instance hosting.
"""

from __future__ import annotations

import threading
import time

from fastapi import HTTPException, Request


class RateLimiter:
    def __init__(self, per_minute: int):
        self.capacity = max(1, per_minute)
        self.rate = self.capacity / 60.0
        self._buckets: dict[str, tuple[float, float]] = {}
        self._lock = threading.Lock()

    def check(self, key: str) -> float:
        """Consume one token. Returns 0 if allowed, else seconds until the next token."""
        now = time.monotonic()
        with self._lock:
            tokens, last = self._buckets.get(key, (float(self.capacity), now))
            tokens = min(self.capacity, tokens + (now - last) * self.rate)
            if tokens >= 1:
                self._buckets[key] = (tokens - 1, now)
                if len(self._buckets) > 10_000:  # bound memory
                    self._buckets.pop(next(iter(self._buckets)))
                return 0.0
            self._buckets[key] = (tokens, now)
            return (1 - tokens) / self.rate

    def __call__(self, request: Request) -> None:
        key = request.client.host if request.client else "unknown"
        wait = self.check(key)
        if wait > 0:
            raise HTTPException(
                status_code=429,
                detail=f"Too many AI requests. Please wait {int(wait) + 1} s and try again.",
                headers={"Retry-After": str(int(wait) + 1)},
            )
