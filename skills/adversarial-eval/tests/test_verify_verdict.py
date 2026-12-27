#!/usr/bin/env python3
"""Regression tests for the evidence gate itself.

Why these exist: the gate was audited on 2026-10-29 and found to accept a verdict whose
EXECUTED check invented `command` / `expected` / `actual` as prose — even with
`--strict-files`, because the artifact path was optional. Each test below pins one
fabrication path shut; if the gate ever loosens back to "shape only", these fail.
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "verify_verdict.py"


def base_verdict():
    return {
        "verdict": "PASS",
        "standards": {
            "locked_before_execution": True,
            "criteria": [{"id": "C1", "requirement": "教案含完整推导", "must": True, "method": "EXECUTED"}],
            "fatal_checked": True,
        },
        "findings": [],
        "checks": [
            {
                "id": "T1",
                "kind": "EXECUTED",
                "command": "python3 gen.py",
                "expected": "exit 0",
                "actual": "exit 0",
                "exit_code": 0,
                "stdout_file": "out.log",
            }
        ],
        "checked": ["全部章节"],
        "unchecked": [{"item": "附录", "reason": "本次交付不含附录"}],
        "residual_risk": "审查者与被审对象同模型族，可能共享盲区",
        "report_text": "判定：PASS。依据见 checks 与证据文件。",
    }


def run(tmpdir, verdict, extra_args=()):
    path = Path(tmpdir) / "verdict.json"
    path.write_text(json.dumps(verdict, ensure_ascii=False), encoding="utf-8")
    cmd = [sys.executable, str(SCRIPT), str(path), "--base", tmpdir, *extra_args]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    return proc.returncode, proc.stdout


class TestEvidenceGate(unittest.TestCase):
    def setUp(self):
        self._stack = tempfile.TemporaryDirectory()
        self.tmp = self._stack.name
        Path(self.tmp, "out.log").write_text("ran for real, 42 tests passed\n", encoding="utf-8")

    def tearDown(self):
        self._stack.cleanup()

    def test_clean_verdict_passes_strict_gate(self):
        code, out = run(self.tmp, base_verdict(), extra_args=("--strict-files",))
        self.assertEqual(code, 0, out)

    def test_executed_without_exit_code_is_rejected(self):
        v = base_verdict()
        del v["checks"][0]["exit_code"]
        code, out = run(self.tmp, v)
        self.assertEqual(code, 1, out)
        self.assertIn("V23", out)

    def test_executed_without_artifact_is_rejected_in_strict_mode(self):
        """核心回归：只有散文式 command/actual、没有任何工件的执行声明，不得过门禁。"""
        v = base_verdict()
        del v["checks"][0]["stdout_file"]
        code, out = run(self.tmp, v, extra_args=("--strict-files",))
        self.assertEqual(code, 1, out)
        self.assertIn("V24", out)

    def test_declared_artifact_must_exist(self):
        v = base_verdict()
        v["checks"][0]["stdout_file"] = "never-written.log"
        code, out = run(self.tmp, v, extra_args=("--strict-files",))
        self.assertEqual(code, 1, out)
        self.assertIn("V13", out)

    def test_empty_artifact_is_rejected(self):
        Path(self.tmp, "empty.log").write_text("", encoding="utf-8")
        v = base_verdict()
        v["checks"][0]["stdout_file"] = "empty.log"
        code, out = run(self.tmp, v, extra_args=("--strict-files",))
        self.assertEqual(code, 1, out)
        self.assertIn("V25", out)

    def test_hedged_report_is_rejected(self):
        v = base_verdict()
        v["report_text"] = "整体不错，仍有提升空间。"
        code, out = run(self.tmp, v)
        self.assertEqual(code, 1, out)
        self.assertIn("V20", out)

    def test_missing_coverage_or_risk_is_rejected(self):
        v = base_verdict()
        del v["unchecked"]
        v["residual_risk"] = "无"
        code, out = run(self.tmp, v)
        self.assertEqual(code, 1, out)
        self.assertIn("V17", out)
        self.assertIn("V19", out)

    def test_standards_drift_is_rejected(self):
        v = base_verdict()
        v["standards"]["entry_hash"] = "a" * 32
        v["standards"]["final_hash"] = "b" * 32
        code, out = run(self.tmp, v)
        self.assertEqual(code, 1, out)
        self.assertIn("V04", out)

    def test_open_major_blocks_pass(self):
        v = base_verdict()
        v["findings"] = [
            {
                "id": "F1",
                "severity": "MAJOR",
                "title": "关键推导跳步",
                "location": "§3",
                "evidence": "由 (2) 直接跳到 (5)，缺少积分区间换元",
                "confidence": "VERIFIED",
                "status": "OPEN",
            }
        ]
        code, out = run(self.tmp, v)
        self.assertEqual(code, 1, out)
        self.assertIn("V10", out)

    def test_not_run_is_a_legal_verdict(self):
        v = base_verdict()
        v["verdict"] = "NOT_RUN"
        v["checks"] = [{"id": "T1", "kind": "NOT_RUN"}]
        v["report_text"] = "判定：NOT_RUN。环境缺少 LaTeX，未执行编译检查。"
        code, out = run(self.tmp, v)
        self.assertEqual(code, 0, out)

    def test_static_check_must_say_why_it_was_not_run(self):
        v = base_verdict()
        v["checks"].append({"id": "T2", "kind": "STATIC", "target": "逐节对照大纲"})
        code, out = run(self.tmp, v)
        self.assertEqual(code, 1, out)
        self.assertIn("V14", out)


class TestRepoGateExamples(unittest.TestCase):
    """仓库里被 README 当作范式的 verdict 文件必须继续过门禁，否则文档就是假承诺。"""

    def test_stress_test_verdict_still_satisfies_gate(self):
        repo = Path(__file__).resolve().parents[3]
        verdict = repo / "document-quality-engineering" / "examples" / "stress-test" / "verdict.yaml"
        if not os.path.exists(verdict):
            self.fail("stress-test 示例缺失：README 当作范式的 verdict 必须在库内，不能静默跳过")
        cmd = [
            sys.executable, str(SCRIPT), str(verdict),
            "--hedges", str(SCRIPT.parent.parent / "references" / "hedge-phrases.txt"),
            "--strict-files",
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
