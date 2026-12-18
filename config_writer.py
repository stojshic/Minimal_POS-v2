"""Mirrors an admin's Settings-page changes back into config.py's own
source text, so a fresh install reading only config.py (no settings DB
entry yet, e.g. after a reinstall) picks up the last values the admin
actually configured - not the original placeholder defaults.

Only ever rewrites the single literal that changed, found by parsing
config.py with `ast` and replacing just that node's exact source span.
Every other line, comment and bit of formatting is left untouched, and a
parse failure or a key that can't be found leaves the file untouched
entirely - the settings DB write (the real source of truth at runtime)
has already succeeded either way, so this is a best-effort mirror, never
a required step.
"""
from __future__ import annotations

import ast
import json
from pathlib import Path
from typing import Any

CONFIG_PATH = Path(__file__).resolve().parent / "config.py"


def _literal(value: Any) -> str:
    if isinstance(value, bool):
        return "True" if value else "False"
    if isinstance(value, (int, float)):
        return repr(value)
    if value is None:
        return "None"
    return json.dumps(value)


def _find_value_node(tree: ast.Module, dict_name: str, key_path: tuple[str, ...]):
    for node in ast.walk(tree):
        if not (isinstance(node, ast.Assign) and any(
            isinstance(t, ast.Name) and t.id == dict_name for t in node.targets
        )):
            continue
        value_node = node.value
        for key in key_path:
            if not isinstance(value_node, ast.Dict):
                return None
            match = next(
                (v for k, v in zip(value_node.keys, value_node.values)
                 if isinstance(k, ast.Constant) and k.value == key),
                None,
            )
            if match is None:
                return None
            value_node = match
        return value_node
    return None


def set_config_values(updates: dict[tuple[str, tuple[str, ...]], Any]) -> bool:
    """updates maps (dict_name, key_path) -> new_value, e.g.
    {("STORE_CONFIG", ("pib",)): "123456789"}. Every update is applied
    against one read/parse/write of config.py, so a single Settings save
    (e.g. name + address + pib together) only touches the file once.
    Returns whether anything was actually written."""
    try:
        source = CONFIG_PATH.read_text(encoding="utf-8")
        tree = ast.parse(source)
    except (OSError, SyntaxError):
        return False

    # Resolve every target node's source span up front, against the
    # *original* text - mutating lines between lookups would invalidate
    # the remaining offsets.
    spans = []
    for (dict_name, key_path), value in updates.items():
        node = _find_value_node(tree, dict_name, key_path)
        if node is None or node.lineno != node.end_lineno:
            continue  # not found, or not a single-line literal - skip safely
        spans.append((node.lineno, node.col_offset, node.end_col_offset, _literal(value)))

    if not spans:
        return False

    lines = source.splitlines(keepends=True)
    # Apply bottom-to-top so an earlier replacement never shifts the
    # column offsets of one later in the same line... though in practice
    # every span here is on its own line.
    for lineno, col, end_col, literal in sorted(spans, reverse=True):
        line = lines[lineno - 1]
        lines[lineno - 1] = line[:col] + literal + line[end_col:]

    new_source = "".join(lines)
    tmp_path = CONFIG_PATH.with_suffix(".py.tmp")
    tmp_path.write_text(new_source, encoding="utf-8")
    tmp_path.replace(CONFIG_PATH)
    return True
