#!/usr/bin/env python3
"""记忆溯源与时效门禁回归：active 记忆必须有来源，易过期类型必须有复核日期。

审计时的状态：lint 只检查 name/title/type/scope/status/created/updated，
`source` 仅出现在模板里、没人写也照样通过；project/reference 类记忆没有任何到期机制，
过期决策可以无限期继续影响当前任务（铁律 2 只在文档里提醒）。
本用例把这两条从"提醒"升级为"非零退出"。
"""

import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def run_lin(root):
    return subprocess.run(
        ["node", str(root / "bin" / "hippo.mjs"), "lint"],
        capture_output=True,
        text=True,
    )


class Sandbox(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, True)
        shutil.copytree(ROOT / "bin", self.dir / "bin")
        shutil.copytree(ROOT / "memory", self.dir / "memory")
        shutil.copytree(ROOT / "eval", self.dir / "eval")

    def memory(self, rel):
        return self.dir / "memory" / rel

    def write(self, rel, text):
        path = self.memory(rel)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        return path

    def reindex(self):
        subprocess.run(["node", str(self.dir / "bin" / "hippo.mjs"), "index"],
                       capture_output=True, text=True, check=True)


GOOD = """---
name: probe
title: 探测用记忆
description: 当用户提到探测、夹具、fixture 时使用——这是一条用于门禁回归的测试记忆。
type: reference
scope: global
status: active
tags: [探测, fixture]
created: 2026-10-29
updated: 2026-10-29
review_by: 2027-04-27
source: 审计夹具
---

一句话事实。
"""


class TestMemoryProvenance(Sandbox):
    def test_repo_baseline_passes_lint(self):
        proc = run_lin(ROOT)
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)

    def test_active_memory_without_source_fails(self):
        self.write("reference/probe.md", GOOD.replace("source: 审计夹具\n", ""))
        proc = run_lin(self.dir)
        self.assertEqual(proc.returncode, 1, proc.stdout)
        self.assertIn("缺少 source", proc.stdout)

    def test_project_memory_without_review_date_fails(self):
        text = GOOD.replace("type: reference", "type: project").replace("review_by: 2027-04-27\n", "")
        self.write("project/probe.md", text)
        proc = run_lin(self.dir)
        self.assertEqual(proc.returncode, 1, proc.stdout)
        self.assertIn("review_by", proc.stdout)

    def test_expired_review_date_warns_but_does_not_block(self):
        self.write("reference/probe.md", GOOD.replace("2027-04-27", "2026-01-01"))
        self.reindex()
        proc = run_lin(self.dir)
        self.assertEqual(proc.returncode, 0, proc.stdout)
        self.assertIn("已到期", proc.stdout)

    def test_superseded_without_successor_fails(self):
        text = GOOD.replace("status: active", "status: superseded")
        self.write("reference/probe.md", text)
        proc = run_lin(self.dir)
        self.assertEqual(proc.returncode, 1, proc.stdout)
        self.assertIn("superseded_by", proc.stdout)

    def test_user_preference_type_need_not_expire(self):
        """反向保护：user/feedback 类是长期偏好，不该被强制要求 review_by。"""
        text = GOOD.replace("type: reference", "type: feedback").replace("review_by: 2027-04-27\n", "")
        self.write("feedback/probe.md", text)
        self.reindex()
        proc = run_lin(self.dir)
        self.assertEqual(proc.returncode, 0, proc.stdout)

    def test_every_live_memory_has_source(self):
        """现状守卫：仓库里 23 条 active 记忆全部可溯源。"""
        missing = []
        for file in (ROOT / "memory").rglob("*.md"):
            if file.name in ("MEMORY.md", "_template.md") or "sessions" in str(file.relative_to(ROOT / "memory")):
                continue
            text = file.read_text(encoding="utf-8")
            if "status: active" in text and "source:" not in text:
                missing.append(str(file.relative_to(ROOT)))
        self.assertEqual(missing, [], f"这些记忆无来源：{missing}")


class TestIndexSync(Sandbox):
    def test_unindexed_memory_fails_lint(self):
        """新增 active 记忆但不重建索引：lint 必须非零退出，而不是只 WARN。"""
        self.write("reference/probe.md", GOOD)
        proc = run_lin(self.dir)
        self.assertEqual(proc.returncode, 1, proc.stdout)
        self.assertIn("不同步", proc.stdout)

    def test_index_check_rejects_drift(self):
        self.write("reference/probe.md", GOOD)
        proc = subprocess.run(
            ["node", str(self.dir / "bin" / "hippo.mjs"), "index", "--check"],
            capture_output=True, text=True,
        )
        self.assertEqual(proc.returncode, 1, proc.stdout)
        self.assertIn("不同步", proc.stdout)


if __name__ == "__main__":
    unittest.main(verbosity=2)
