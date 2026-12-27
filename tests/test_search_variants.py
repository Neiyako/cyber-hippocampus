#!/usr/bin/env python3
"""多说法检索回归：单查询漏掉的记忆，--variants 合并后应能进候选。"""

import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
IGNORE = shutil.ignore_patterns(".git", "__pycache__", "*.pyc", ".DS_Store", ".qoder-credits", "node_modules", "evals", "audit")


class TestSearchVariants(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.repo = self.tmp / "repo"
        shutil.copytree(ROOT, self.repo, ignore=IGNORE)
        # 只验证 --variants 合并逻辑：清空仓库真实记忆，否则真实语料里的
        # 「鲸鱼」等词会和 alpha/beta 抢分，单查询结果随语料漂移。
        memory_root = self.repo / "memory"
        if memory_root.exists():
            shutil.rmtree(memory_root)
        self.memory = memory_root / "reference"
        self.memory.mkdir(parents=True)
        (self.memory / "alpha.md").write_text(
            "---\nname: alpha\ntitle: 甲\n"
            "description: 标准术语甲，只描述甲\n"
            "type: reference\nscope: global\nstatus: active\ntags: [甲]\n"
            "aliases: [蓝色鲸鱼]\nsource: test\nreview_by: 2027-01-01\n"
            "created: 2026-10-30\nupdated: 2026-10-30\n---\n甲。\n",
            encoding="utf-8",
        )
        (self.memory / "beta.md").write_text(
            "---\nname: beta\ntitle: 乙\n"
            "description: 标准术语乙，只描述乙\n"
            "type: reference\nscope: global\nstatus: active\ntags: [乙]\n"
            "aliases: [绿色大象]\nsource: test\nreview_by: 2027-01-01\n"
            "created: 2026-10-30\nupdated: 2026-10-30\n---\n乙。\n",
            encoding="utf-8",
        )

    def search(self, *args):
        proc = subprocess.run(["node", str(self.repo / "bin" / "hippo.mjs"), "search", *args],
                              capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        return json.loads(proc.stdout)

    def test_variants_union_recovers_second_memory(self):
        single = self.search("蓝色鲸鱼", "--json", "--k", "2")
        self.assertEqual([item["id"] for item in single], ["reference/alpha.md"])
        merged = self.search("蓝色鲸鱼", "--variants", "绿色大象", "--json", "--k", "2")
        self.assertEqual({item["id"] for item in merged}, {"reference/alpha.md", "reference/beta.md"})

    def test_variant_merge_takes_k_per_variant(self):
        """k 是每个说法的候选数，不是合并后的总数；否则第二个说法必被挤掉。"""
        merged = self.search("蓝色鲸鱼", "--variants", "绿色大象", "--json", "--k", "1")
        self.assertEqual({item["id"] for item in merged},
                         {"reference/alpha.md", "reference/beta.md"})

    def test_no_variants_keeps_single_query_behavior(self):
        plain = self.search("蓝色鲸鱼", "--json", "--k", "2")
        explicit = self.search("蓝色鲸鱼", "--variants", "", "--json", "--k", "2")
        self.assertEqual(plain, explicit)


if __name__ == "__main__":
    unittest.main(verbosity=2)
