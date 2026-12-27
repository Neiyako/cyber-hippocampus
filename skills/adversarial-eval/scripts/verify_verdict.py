#!/usr/bin/env python3
"""Evidence gate for adversarial-eval: verify a verdict file before anything is reported as PASS.

Usage:
    python3 scripts/verify_verdict.py <verdict.yaml|verdict.json> [--base DIR]
            [--hedges FILE] [--report FILE] [--strict-files]

Evidence rule (why it exists): a record that only says "I ran it" is a claim, not
evidence. Every check with kind=EXECUTED must therefore carry an exit_code, and in
--strict-files mode it must also point at a captured artifact (stdout_file / artifact)
that exists and is non-empty. Fabricating an artifact is possible, but it has to be
created, it can be diffed, and it leaves a timestamp — unlike prose in a verdict file.

Exit codes: 0 = gate satisfied, 1 = gate violated (the verdict may not be reported as passed),
2 = input unusable. Prints one violation per line.
"""
from __future__ import annotations

import json
import os
import sys

VERDICTS = {"PASS", "CONDITIONAL_PASS", "FAIL", "INSUFFICIENT_EVIDENCE", "NOT_RUN"}
EVIDENCE_LEVELS = {"VERIFIED", "HIGH_INFERENCE", "TO_VERIFY", "NOT_FOUND", "NOT_CHECKED"}
BLOCKING = {"BLOCKER", "MAJOR"}
KINDS = {"EXECUTED", "STATIC", "PLANNED", "SKIPPED", "FAILED", "NOT_RUN"}

DEFAULT_HEDGES = [
    "整体不错", "仍有提升空间", "有所提升", "各有优缺点", "优缺点并存",
    "总体质量较高", "基本满足要求", "较为完善", "进一步完善", "进一步优化",
    "一定程度上", "总体而言良好", "可圈可点", "不乏亮点", "瑕不掩瑜",
    "room for improvement", "generally good", "a few minor issues", "overall solid",
    "mixed but", "it depends", "could be further optimized",
]


def load_verdict(path):
    with open(path, encoding="utf-8") as handle:
        text = handle.read()
    if path.endswith((".json", ".jsonc")):
        return json.loads(text)
    try:
        import yaml  # type: ignore
    except ImportError:
        raise SystemExit("[V00] need PyYAML for .yaml input, or pass a .json verdict")
    return yaml.safe_load(text)


def as_list(value):
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def check(verdict, base, hedges, strict_files):
    out = []
    verdict_value = str(verdict.get("verdict") or "").upper()
    if verdict_value not in VERDICTS:
        out.append(f"V01 verdict must be one of {sorted(VERDICTS)}, got {verdict.get('verdict')!r}")

    # Gate 1 — standards existed before the check
    std = verdict.get("standards") or {}
    if std.get("locked_before_execution") is not True:
        out.append("V02 standards.locked_before_execution must be true")
    criteria = as_list(std.get("criteria"))
    if not criteria:
        out.append("V03 standards.criteria is empty: nothing could fail")
    for i, item in enumerate(criteria):
        if not isinstance(item, dict):
            out.append(f"V03 standards.criteria[{i}] is not a mapping")
            continue
        missing = [k for k in ("id", "requirement") if not item.get(k)]
        if missing:
            out.append(f"V03 standards.criteria[{i}] missing {missing}")

    # Gate 2 — no silent standard drift
    entry, final = std.get("entry_hash"), std.get("final_hash")
    if entry and final and entry != final:
        out.append(f"V04 standards changed mid-task ({entry} -> {final}); needs approval + scope_changes")
    for i, change in enumerate(as_list(std.get("scope_changes"))):
        if not isinstance(change, dict) or not change.get("approved_by"):
            out.append(f"V05 standards.scope_changes[{i}] lacks approved_by")

    # Gate 3 — blocking findings cannot be talked away
    findings = [f for f in as_list(verdict.get("findings")) if isinstance(f, dict)]
    blocking = [f for f in findings
                if str(f.get("severity", "")).upper() in BLOCKING
                and str(f.get("status", "OPEN")).upper() != "RESOLVED"]
    for f in blocking:
        ident = f.get("id") or f.get("title") or "?"
        if not f.get("location"):
            out.append(f"V06 finding {ident}: BLOCKER/MAJOR needs a concrete location")
        if not f.get("evidence"):
            out.append(f"V06 finding {ident}: BLOCKER/MAJOR needs evidence, not an assertion")
        if str(f.get("confidence", "VERIFIED")).upper() not in EVIDENCE_LEVELS:
            out.append(f"V07 finding {ident}: unknown confidence level")
        status = str(f.get("status", "OPEN")).upper()
        if status == "WONTFIX" and not f.get("approved_by"):
            out.append(f"V08 finding {ident}: WONTFIX requires approved_by")
        if status == "NOT_APPLICABLE" and not f.get("reason"):
            out.append(f"V09 finding {ident}: NOT_APPLICABLE requires reason")
    if verdict_value == "PASS" and blocking:
        out.append(f"V10 verdict=PASS while {len(blocking)} BLOCKER/MAJOR findings are unresolved")
    if verdict_value == "PASS" and findings and not any(
            str(f.get("severity", "")).upper() in BLOCKING for f in findings) and std.get("fatal_checked") is not True:
        out.append("V22 verdict=PASS but nothing shows the fatal-defect path was checked (set standards.fatal_checked: true)")

    # Gate 4 — claims of running must be backed
    checks = as_list(verdict.get("checks"))
    kinds = {}
    for i, item in enumerate(checks):
        if not isinstance(item, dict):
            out.append(f"V11 checks[{i}] is not a mapping")
            continue
        kind = str(item.get("kind", "")).upper()
        if kind not in KINDS:
            out.append(f"V11 checks[{i}].kind must be one of {sorted(KINDS)}")
            continue
        kinds.setdefault(kind, []).append(item)
        if kind == "EXECUTED":
            for field in ("command", "expected", "actual"):
                if not item.get(field):
                    out.append(f"V12 checks[{i}]: EXECUTED requires {field}")
            if not isinstance(item.get("exit_code"), int):
                out.append(
                    f"V23 checks[{i}]: EXECUTED must record an integer exit_code; "
                    '"it ran" without an exit code is a claim, not evidence'
                )
            artifact = item.get("stdout_file") or item.get("artifact")
            if strict_files and not artifact:
                out.append(
                    f"V24 checks[{i}]: strict mode requires EXECUTED to capture an artifact "
                    "(stdout_file/artifact) holding the real output"
                )
            if artifact:
                target = artifact if os.path.isabs(artifact) else os.path.join(base, artifact)
                if not os.path.exists(target):
                    out.append(f"V13 checks[{i}]: evidence file {artifact} does not exist")
                elif os.path.getsize(target) == 0:
                    out.append(f"V25 checks[{i}]: evidence file {artifact} is empty")
        elif kind in ("STATIC", "PLANNED") and not item.get("not_executed_reason"):
            out.append(f"V14 checks[{i}]: {kind} must state not_executed_reason")

    executed = kinds.get("EXECUTED", [])
    if verdict_value in ("PASS", "CONDITIONAL_PASS"):
        for crit in [c for c in criteria if isinstance(c, dict) and c.get("must") is True]:
            if str(crit.get("method", "")).upper() in ("EXECUTED", "RUN") and not executed:
                out.append(f"V15 criterion {crit.get('id')} demands execution but nothing was executed")
        if not checks:
            out.append("V16 no checks recorded: a pass with zero checks is unverifiable")

    # Gate 5 — coverage stated, not implied
    for field in ("checked", "unchecked"):
        if verdict.get(field) is None:
            out.append(f"V17 top-level `{field}` list is required")
    for item in as_list(verdict.get("unchecked")):
        if isinstance(item, dict) and not (item.get("reason") or item.get("why")):
            out.append("V18 every unchecked item needs a reason")
    if str(verdict.get("residual_risk", "")).strip() in ("", "无", "none", "None", "-"):
        out.append("V19 residual_risk empty: state the blind spots")

    # Gate 6 — conclusion-free hedging
    report = verdict.get("report_text")
    if isinstance(report, str) and report.strip():
        hits = list(dict.fromkeys(p for p in hedges if p and p.lower() in report.lower()))
        if hits:
            out.append(f"V20 report uses conclusion-free hedging: {hits[:8]}")
    elif verdict_value in VERDICTS:
        out.append("V21 report_text missing (inline or via --report): the verdict sentence needs its evidence")

    return out, verdict_value, kinds


def main(argv):
    if len(argv) < 2 or argv[1] in ("-h", "--help"):
        print(__doc__)
        return 2
    path = argv[1]
    base = os.path.dirname(os.path.abspath(path)) or "."
    strict = "--strict-files" in argv
    if "--base" in argv:
        base = argv[argv.index("--base") + 1]
    hedges = list(DEFAULT_HEDGES)
    if "--hedges" in argv:
        extra = argv[argv.index("--hedges") + 1]
        if os.path.exists(extra):
            with open(extra, encoding="utf-8") as handle:
                hedges += [l.strip() for l in handle if l.strip() and not l.startswith("#")]
    try:
        verdict = load_verdict(path)
    except Exception as error:  # noqa: BLE001
        print(f"[V00] cannot parse {path}: {error}")
        return 2
    if not isinstance(verdict, dict):
        print("[V00] verdict file must be a mapping")
        return 2
    if "--report" in argv:
        rp = argv[argv.index("--report") + 1]
        with open(rp, encoding="utf-8") as handle:
            verdict["report_text"] = handle.read()

    violations, value, kinds = check(verdict, base, hedges, strict)
    print(f"verdict={value or 'UNSET'} checks={{{', '.join(f'{k}:{len(v)}' for k, v in sorted(kinds.items()))}}} violations={len(violations)}")
    for item in violations:
        print("  " + item)
    if violations:
        print(f"GATE VIOLATED — must not be reported as {value}")
        return 1
    print(f"GATE SATISFIED — {value}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
