"""OpenSWMM 6 user flags: named notes on nodes, links and subcatchments, kept in the model file.

    [USER_FLAGS]
    ;;Name            Type     Description
    INSPECTED         BOOLEAN  "Seen on site?"

    [USER_FLAG_VALUES]
    ;;Object type  Object  Flag       Value
    NODE           J1      INSPECTED  YES

Flags never change results. EPA SWMM 5 doesn't know the two sections and stops on
them, so ``epa_inp`` leaves them out of its run copy.

OpenSWMM keeps one value per object and flag, not one per input field. To say where
one field's value came from, Saturday-SWMM uses a STRING flag named after the field:
``ROUGHNESS_SOURCE``, ``MAX_DEPTH_SOURCE`` (see frontend/src/lib/flags.ts).
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Callable, Iterable, Optional

from fastapi import HTTPException

from app.services.inp_model_service import FLAG_KIND, ParsedModel, _is_comment, _quote_if_needed, _tokenize

FLAGS = "USER_FLAGS"
VALUES = "USER_FLAG_VALUES"
TYPES = ("BOOLEAN", "INTEGER", "REAL", "STRING")
#: The word the engine writes and looks up for each kind of object. ("SUBCATCH" is read too.)
OBJECT_WORD = {"node": "NODE", "link": "LINK", "subcatchment": "SUBCATCHMENT", "raingage": "GAGE"}
_YES = {"YES", "TRUE", "ON", "1"}
_NO = {"NO", "FALSE", "OFF", "0"}
_NAME = re.compile(r"^[A-Z][A-Z0-9_]*$")


def clean_value(kind: str, value: Any) -> Optional[str]:
    """``value`` as the engine should read it, or None when it doesn't fit the flag's type."""
    v = ("YES" if value else "NO") if isinstance(value, bool) else str(value).strip()
    if not v or '"' in v or "\n" in v or "\r" in v:
        return None
    if kind == "BOOLEAN":
        return "YES" if v.upper() in _YES else "NO" if v.upper() in _NO else None
    if kind == "INTEGER":
        return v if re.fullmatch(r"[-+]?\d+", v) else None
    if kind == "REAL":
        return v if re.fullmatch(r"[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?", v) else None
    return v


def read_defs(model: ParsedModel) -> dict[str, dict[str, str]]:
    """Declared flags by name, in file order. An unknown type reads as STRING, as in the engine."""
    out: dict[str, dict[str, str]] = {}
    for _, raw in model.sections.get(FLAGS, []):
        t = [] if _is_comment(raw) else _tokenize(raw)
        if len(t) >= 2:
            kind = t[1].upper()
            name = t[0].upper()
            out[name] = {"name": name, "type": kind if kind in TYPES else "STRING", "description": t[2] if len(t) > 2 else ""}
    return out


def _value_rows(model: ParsedModel) -> Iterable[tuple[int, tuple[Optional[str], str, str], list[str]]]:
    """(line, (kind, id, FLAG), tokens) of every complete [USER_FLAG_VALUES] row; the ID is lower-cased for matching."""
    for idx, raw in model.sections.get(VALUES, []):
        t = [] if _is_comment(raw) else _tokenize(raw)
        if len(t) >= 4:
            yield idx, (FLAG_KIND.get(t[0].upper()), t[1].lower(), t[2].upper()), t


def _def_line(d: dict[str, str]) -> str:
    desc = f' "{d["description"]}"' if d["description"] else ""
    return f"{d['name']:<24} {d['type']:<8}{desc}\n"


def _value_line(kind: str, oid: str, flag: str, value: str) -> str:
    return f"{OBJECT_WORD[kind]:<14} {_quote_if_needed(oid):<16} {flag:<24} {_quote_if_needed(value)}\n"


def _bad(detail: str) -> HTTPException:
    return HTTPException(status_code=400, detail=detail)


def update(
    inp: Path,
    define: list[dict[str, str]],
    remove: list[str],
    values: list[dict[str, Any]],
) -> dict[str, int]:
    """Declare flags, remove flags (with their values) and set or clear values, in one write.

    Each of ``values`` is {object_type, id, flag, value}; a value of None or "" clears it.
    Nothing is written when any part is wrong.
    """
    from app.services.inp_model_service import inp_model_service

    model = inp_model_service.load(inp)
    defs = read_defs(model)
    rows = list(_value_rows(model))
    gone = {n.strip().upper() for n in remove}
    for n in gone:
        defs.pop(n, None)

    for d in define:
        name, kind, desc = str(d["name"]).strip().upper(), str(d["type"]).upper(), " ".join(str(d.get("description") or "").split())
        if not _NAME.match(name):
            raise _bad(f"“{d['name']}” can’t be a flag name. Use letters, numbers and _ and start with a letter, like INSPECTED.")
        if kind not in TYPES:
            raise _bad(f"Unknown flag type: {d['type']}")
        if '"' in desc:
            raise _bad("A flag’s description can’t contain double quotes.")
        if name in defs and defs[name]["type"] != kind:
            for _, (_, _, flag), t in rows:
                if flag == name and clean_value(kind, t[3]) is None:
                    raise _bad(f"{name} can’t become {kind}: {t[1]} has the value “{t[3]}”.")
        defs[name] = {"name": name, "type": kind, "description": desc}

    ids = {
        "node": {i.lower(): i for i in model.all_nodes()},
        "link": {i.lower(): i for i in model.all_links()},
        "subcatchment": {i.lower(): i for i in model.subcatchments},
    }
    changes: dict[tuple[str, str, str], Optional[str]] = {}
    for v in values:
        kind, oid, flag = v["object_type"], str(v["id"]), str(v["flag"]).strip().upper()
        if oid.lower() not in ids[kind]:
            raise HTTPException(status_code=404, detail=f"There is no {kind} called {oid}")
        val: Optional[str] = None
        if v.get("value") is not None and str(v["value"]).strip() != "":
            if flag not in defs:
                raise _bad(f"There is no flag called {flag}")
            val = clean_value(defs[flag]["type"], v["value"])
            if val is None:
                want = {"BOOLEAN": "YES or NO", "INTEGER": "a whole number", "REAL": "a number"}.get(defs[flag]["type"], "text without double quotes")
                raise _bad(f"{flag} takes {want}, not “{v['value']}”.")
        changes[(kind, oid.lower(), flag)] = val

    replace: dict[int, str] = {}
    drop: set[int] = set()
    written: set[tuple[str, str, str]] = set()
    # The last row for an object and flag is the one that counts, so earlier repeats go.
    for idx, key, _ in reversed(rows):
        if key[2] in gone and key[2] not in defs:
            drop.add(idx)
        elif key in changes:
            val = changes[key]  # type: ignore[index]
            if val is None or key in written:
                drop.add(idx)
            else:
                replace[idx] = _value_line(key[0], ids[key[0]][key[1]], key[2], val)  # type: ignore[index]
                written.add(key)  # type: ignore[arg-type]
    fresh = [_value_line(k, ids[k][o], f, val) for (k, o, f), val in changes.items() if val is not None and (k, o, f) not in written]

    lines = [replace.get(i, ln) for i, ln in enumerate(model.lines) if i not in drop]
    if define or gone:
        lines = _write_section(lines, FLAGS, ";;Name                   Type     Description\n", lambda old: _merge_defs(old, defs))
    if fresh or drop:
        lines = _write_section(lines, VALUES, ";;Object type  Object           Flag                     Value\n", lambda old: old + fresh)
    if lines != model.lines:
        inp_model_service._write_lines(inp, lines)
    return {"flags": len(defs), "changed": len(changes)}


def _merge_defs(old: list[str], defs: dict[str, dict[str, str]]) -> list[str]:
    """[USER_FLAGS] rows for ``defs``; rows that already say the same stay as typed."""
    out: list[str] = []
    seen: set[str] = set()
    for ln in old:
        t = [] if _is_comment(ln) else _tokenize(ln)
        if not t:
            out.append(ln)
            continue
        d = defs.get(t[0].upper())
        if d is None or d["name"] in seen:
            continue
        seen.add(d["name"])
        same = len(t) > 1 and t[1].upper() == d["type"] and (t[2] if len(t) > 2 else "") == d["description"]
        out.append(ln if same else _def_line(d))
    return out + [_def_line(d) for n, d in defs.items() if n not in seen]


def _write_section(lines: list[str], name: str, header: str, change: Callable[[list[str]], list[str]]) -> list[str]:
    """Rewrite one section's rows, adding the section when it's missing and dropping it when it ends up empty."""

    def heading(ln: str) -> Optional[str]:
        s = ln.strip()
        return s[1:-1].strip().upper() if s.startswith("[") and s.endswith("]") else None

    heads = [(i, h) for i, h in ((i, heading(ln)) for i, ln in enumerate(lines)) if h]
    at = next((i for i, h in heads if h == name), None)
    if at is None:
        body = change([])
        if not body:
            return lines
        # Before the map sections, like the engine's own files. The engine reads values by their
        # flag's type, so flags have to come before values.
        before = {"MAP", "COORDINATES", "VERTICES", "POLYGONS", "SYMBOLS", "LABELS", "BACKDROP", "END"} | ({VALUES} if name == FLAGS else set())
        i = next((i for i, h in heads if h in before), len(lines))
        block = [f"[{name}]\n", header, *body, "\n"]
        if i and not lines[i - 1].endswith("\n"):
            block[0] = "\n" + block[0]
        if i and lines[i - 1].strip():
            block[0] = "\n" + block[0]
        return "".join([*lines[:i], *block, *lines[i:]]).splitlines(keepends=True)
    end = next((i for i, _ in heads if i > at), len(lines))
    body = [ln if ln.endswith("\n") else ln + "\n" for ln in lines[at + 1 : end]]
    while body and not body[-1].strip():
        body.pop()
    body = change(body)
    if all(_is_comment(ln) for ln in body):
        return [*lines[:at], *lines[end:]]
    return [*lines[: at + 1], *body, "\n", *lines[end:]]


def check(model: ParsedModel, add: Callable[..., None]) -> None:
    """Model check: values OpenSWMM would refuse, and flags on things that aren't in the model."""
    defs = read_defs(model)
    ids = {
        "node": {i.lower() for i in model.all_nodes()},
        "link": {i.lower() for i in model.all_links()},
        "subcatchment": {i.lower() for i in model.subcatchments},
    }
    undeclared: set[str] = set()
    for _, (kind, oid, flag), t in _value_rows(model):
        if flag not in defs:
            undeclared.add(flag)
        elif clean_value(defs[flag]["type"], t[3]) is None:
            add("error", f"Flag {flag} on {t[1]} is “{t[3]}”, which isn’t {defs[flag]['type']}.", kind if kind in ids else None, t[1])
        if kind is None:
            add("warning", f"[USER_FLAG_VALUES] has a flag on “{t[0]}”; OpenSWMM uses NODE, LINK and SUBCATCHMENT.")
        elif kind in ids and oid not in ids[kind]:
            add("warning", f"Flag {flag} is set on {kind} {t[1]}, which doesn’t exist.")
    for flag in sorted(undeclared):
        add("warning", f"Flag {flag} has values but isn’t declared in [USER_FLAGS], so OpenSWMM reads it as text.")
    names = [h.strip().upper() for h in model.sections]
    if FLAGS in names and VALUES in names and names.index(VALUES) < names.index(FLAGS):
        add("warning", "[USER_FLAG_VALUES] comes before [USER_FLAGS], so OpenSWMM reads every flag as text. Move [USER_FLAGS] first.")
