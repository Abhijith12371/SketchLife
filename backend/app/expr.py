"""Validator for the safe expression language used by custom simulations.

Mirrors frontend/src/lib/expr.ts. It only parses and checks expressions
(syntax, whitelisted functions with the right number of arguments, declared
names, length and depth limits); the server never evaluates them.
"""

from __future__ import annotations

import re

MAX_EXPR_LENGTH = 400
MAX_DEPTH = 40

FUNCTIONS: dict[str, tuple[int, int]] = {
    "sin": (1, 1), "cos": (1, 1), "tan": (1, 1), "asin": (1, 1), "acos": (1, 1), "atan": (1, 1),
    "atan2": (2, 2), "sqrt": (1, 1), "abs": (1, 1), "exp": (1, 1), "log": (1, 1), "log10": (1, 1),
    "pow": (2, 2), "min": (1, 8), "max": (1, 8), "floor": (1, 1), "ceil": (1, 1), "round": (1, 1),
    "sign": (1, 1), "hypot": (2, 3), "clamp": (3, 3), "if": (3, 3), "step": (1, 2), "lerp": (3, 3),
    "deg": (1, 1), "rad": (1, 1),
}
BUILTIN_NAMES = {"pi", "PI", "e", "E"}

_TOKEN = re.compile(
    r"\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|([A-Za-z_][A-Za-z0-9_]*)"
    r"|(\*\*|<=|>=|==|!=|&&|\|\||[-+*/%^()<>!?:,]))"
)
_TEMPLATE = re.compile(r"\{([^{}]+?)(?::(\d))?\}")


class ExprError(ValueError):
    pass


def _tokenize(src: str) -> list[str]:
    if len(src) > MAX_EXPR_LENGTH:
        raise ExprError(f"expression longer than {MAX_EXPR_LENGTH} characters")
    out: list[str] = []
    i = 0
    while i < len(src):
        if not src[i:].strip():
            break
        m = _TOKEN.match(src, i)
        if not m or m.end() == i:
            raise ExprError(f'unexpected character "{src[i:].strip()[0]}"')
        out.append(m.group(1) or m.group(2) or m.group(3))
        i = m.end()
    return out


class _Parser:
    def __init__(self, tokens: list[str]):
        self.t = tokens
        self.p = 0
        self.depth = 0
        self.names: set[str] = set()

    def peek(self) -> str | None:
        return self.t[self.p] if self.p < len(self.t) else None

    def eat(self, s: str | None = None) -> str:
        v = self.peek()
        if s is not None and v != s:
            raise ExprError(f'expected "{s}" but found {"the end" if v is None else repr(v)}')
        self.p += 1
        return v  # type: ignore[return-value]

    def _nest(self):
        self.depth += 1
        if self.depth > MAX_DEPTH:
            raise ExprError("expression nested too deeply")

    def expr(self) -> None:
        self._nest()
        self.or_()
        if self.peek() == "?":
            self.eat("?")
            self.expr()
            self.eat(":")
            self.expr()
        self.depth -= 1

    def _chain(self, nxt, ops):
        nxt()
        while self.peek() in ops:
            self.eat()
            nxt()

    def or_(self):
        self._chain(self.and_, ("||",))

    def and_(self):
        self._chain(self.cmp, ("&&",))

    def cmp(self):
        self.add()
        if self.peek() in ("<", "<=", ">", ">=", "==", "!="):
            self.eat()
            self.add()

    def add(self):
        self._chain(self.mul, ("+", "-"))

    def mul(self):
        self._chain(self.unary, ("*", "/", "%"))

    def unary(self):
        self._nest()
        if self.peek() in ("-", "+", "!"):
            self.eat()
            self.unary()
        else:
            self.atom()
            if self.peek() in ("^", "**"):
                self.eat()
                self.unary()
        self.depth -= 1

    def atom(self):
        v = self.peek()
        if v is None:
            raise ExprError("expression ended unexpectedly")
        if v == "(":
            self.eat("(")
            self.expr()
            self.eat(")")
            return
        if v[0].isdigit() or v[0] == ".":
            self.eat()
            return
        if v[0].isalpha() or v[0] == "_":
            self.eat()
            if self.peek() == "(":
                if v not in FUNCTIONS:
                    raise ExprError(f'unknown function "{v}"')
                self.eat("(")
                n = 0
                if self.peek() != ")":
                    self.expr()
                    n = 1
                    while self.peek() == ",":
                        self.eat(",")
                        self.expr()
                        n += 1
                self.eat(")")
                lo, hi = FUNCTIONS[v]
                if not lo <= n <= hi:
                    raise ExprError(f"{v}() takes {lo if lo == hi else f'{lo}-{hi}'} argument(s)")
            else:
                self.names.add(v)
            return
        raise ExprError(f'unexpected "{v}"')


def check_expr(src: str | float | int, known: set[str]) -> str | None:
    """Return an error message, or None when the expression is valid."""
    if isinstance(src, (int, float)):
        return None
    try:
        tokens = _tokenize(src)
        if not tokens:
            raise ExprError("empty expression")
        p = _Parser(tokens)
        p.expr()
        if p.p < len(tokens):
            raise ExprError(f'unexpected "{tokens[p.p]}"')
        for n in p.names:
            if n not in BUILTIN_NAMES and n not in known:
                raise ExprError(f'unknown name "{n}"')
    except ExprError as e:
        return str(e)
    return None


def check_template(tpl: str, known: set[str]) -> str | None:
    for m in _TEMPLATE.finditer(tpl):
        err = check_expr(m.group(1), known)
        if err:
            return err
    return None
