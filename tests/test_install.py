#!/usr/bin/env python3
"""安装与生成索引的端到端回归：多 agent 适配块、项目级自注入拒绝、路径编码。

这些路径会写用户全局配置或常驻索引，静态审查不够；用例都在临时 HOME / 临时仓库里跑，
不接触真实 ~/.claude、~/.codex、~/.qoder-cn、~/.zcode。
"""

import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HIPPO = ROOT / "bin" / "hippo.mjs"


def run(args, cwd=None, home=None):
    env = {**os.environ}
    if home:
        env["HOME"] = str(home)
    return subprocess.run(["node", str(HIPPO), *args], cwd=cwd or ROOT,
                          capture_output=True, text=True, env=env)


class TestInstall(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.home = self.tmp / "home"
        self.home.mkdir()

    def test_user_install_writes_four_targets_and_preserves_content(self):
        claude = self.home / ".claude" / "CLAUDE.md"
        claude.parent.mkdir(parents=True)
        claude.write_text("USER LINE\n", encoding="utf-8")
        proc = run(["install", "--scope", "user", "--target", "all"], home=self.home)
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        block = "<!-- hippo:begin -->"
        for rel in (".claude/CLAUDE.md", ".codex/AGENTS.md", ".qoder-cn/AGENTS.md", ".zcode/AGENTS.md"):
            target = self.home / rel
            self.assertTrue(target.exists(), rel)
            text = target.read_text(encoding="utf-8")
            self.assertEqual(text.count(block), 1, rel)
            self.assertIn("~/.hippo/memory/MEMORY.md", text, rel)
        self.assertIn("USER LINE", claude.read_text(encoding="utf-8"))
        self.assertTrue((self.home / ".hippo" / "AGENTS.md").exists())

    def test_user_install_is_idempotent_and_warns_on_stale_copy(self):
        proc1 = run(["install", "--scope", "user", "--target", "claude"], home=self.home)
        proc2 = run(["install", "--scope", "user", "--target", "claude"], home=self.home)
        self.assertEqual(proc1.returncode, 0, proc1.stdout + proc1.stderr)
        self.assertEqual(proc2.returncode, 0, proc2.stdout + proc2.stderr)
        self.assertIn("不覆盖已有记忆", proc2.stdout)
        self.assertIn("不会刷新已有副本", proc2.stdout)
        text = (self.home / ".claude" / "CLAUDE.md").read_text(encoding="utf-8")
        self.assertEqual(text.count("<!-- hippo:begin -->"), 1)

    def test_project_install_refuses_inside_hub(self):
        proc = run(["install", "--scope", "project", "--target", "all", "--canon", str(ROOT)])
        self.assertEqual(proc.returncode, 1, proc.stdout + proc.stderr)
        self.assertIn("当前目录就是记忆中枢本身", proc.stdout + proc.stderr)

    def test_project_install_writes_only_inside_target_project(self):
        project = self.tmp / "project"
        project.mkdir()
        proc = run(["install", "--scope", "project", "--target", "all", "--canon", str(ROOT)],
                   cwd=project)
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        self.assertTrue((project / "AGENTS.md").exists())
        self.assertTrue((project / "CLAUDE.md").exists())
        self.assertEqual((project / "AGENTS.md").read_text(encoding="utf-8").count("<!-- hippo:begin -->"), 1)


class TestIndexLinks(unittest.TestCase):
    def test_space_and_parentheses_are_percent_encoded(self):
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, True)
        shutil.copytree(ROOT / "bin", tmp / "bin")
        shutil.copytree(ROOT / "memory", tmp / "memory")
        shutil.copytree(ROOT / "eval", tmp / "eval")
        note = tmp / "memory" / "reference" / "中文 空格(括号).md"
        note.write_text(
            "---\nname: 中文 空格(括号)\ntitle: 中文文件名\ndescription: 测试中文空格与括号的链接编码\ntype: reference\n"
            "scope: repo:test\nstatus: active\nsource: test\nreview_by: 2027-01-01\n"
            "created: 2026-10-30\nupdated: 2026-10-30\n---\n正文\n", encoding="utf-8")
        proc = subprocess.run(["node", str(tmp / "bin" / "hippo.mjs"), "index"], cwd=tmp,
                              capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        line = [l for l in (tmp / "memory" / "MEMORY.md").read_text(encoding="utf-8").splitlines()
                if "中文文件名" in l][0]
        self.assertIn("%20", line)
        self.assertIn("%28", line)
        self.assertNotIn(" 空格", line)


if __name__ == "__main__":
    unittest.main(verbosity=2)
