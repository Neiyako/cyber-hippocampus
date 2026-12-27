#!/usr/bin/env node
// 全局 agent 技能分层：热技能留在扫描根，冷技能下架并登记到 protocols/skills-registry.md
//
// 磁盘真相（status 会复核）：
//   ~/.config/agent/skills 是内容主库（真实目录）；
//   ~/.agents/skills、~/.claude/skills、~/.codex/skills 大多是符号链接农场。
// 所以下架一个技能 = 移走那一份真目录 + 删掉若干链接；回滚时链接按原文本 symlinkSync 重建。
// 不能用 rename 搬链接：相对链接（如 ../../.agents/skills/x）一搬就指歪——这是第一版踩过的坑。
//
// 用法：hippo-skills <status|plan|apply|rollback> [--write]
// 与记忆核心分离：只处理技能扫描根/分层清单，不读写 memory/ 或 notes/。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { resolveContext, writeJsonAtomic, readJson } from './lib/core.mjs';

const CTX = resolveContext();
const ROOT = CTX.ROOT;
const PROFILE_DIR = CTX.PROFILE_DIR;
const TEMPLATE_MANIFEST = path.join(ROOT, 'bin', 'skills-tiering.json');
const MANIFEST_FILE = path.join(PROFILE_DIR, 'skills-tiering.json');
if (!fs.existsSync(MANIFEST_FILE)) {
  fs.mkdirSync(PROFILE_DIR, { recursive: true, mode: 0o700 });
  const tpl = readJson(TEMPLATE_MANIFEST, { archiveRoot: '~/.config/agent/skills-archive', scanRoots: [], hot: [], families: [] });
  writeJsonAtomic(MANIFEST_FILE, tpl);
}
const manifest = JSON.parse(fs.readFileSync(MANIFEST_FILE, 'utf8'));
const STATE = path.join(PROFILE_DIR, 'skills-tiering.state.json');
const HOME = os.homedir();
const expand = p => (p.startsWith('~') ? path.join(HOME, p.slice(1)) : path.resolve(p));
const ARCHIVE = expand(manifest.archiveRoot);
const REGISTRY = path.join(PROFILE_DIR, 'skills-registry.md');
const SCAN = manifest.scanRoots.map(expand);
const write = process.argv.includes('--write');
const check = process.argv.includes('--check');
const BUDGET_TOKENS = 2000;

const today = () => new Date().toISOString().slice(0, 10);
const sha1 = t => crypto.createHash('sha1').update(t).digest('hex').slice(0, 12);
const rootKey = r => (r.startsWith(HOME) ? r.slice(HOME.length + 1) : r).replace(/[/.]/g, '_');
const est = t => { const c = (t.match(/[一-鿿]/g) || []).length; return Math.round(c + (t.length - c) / 3.6); };

function frontmatter(file, key) {
  const text = fs.readFileSync(file, 'utf8');
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  if (!m) return '';
  const block = m[1];
  const inline = block.match(new RegExp(`^${key}:[ \\t]*([^\\n]*)(?=[\\n]|$)`, 'm'));
  if (inline && inline[1].trim() && !/^[>|&!?-]*$/.test(inline[1].trim())) return inline[1].trim();
  const folded = block.match(new RegExp(`^${key}:[ \\t]*[>|][+-]?[ \\t]*\\n((?:[ \\t]+.*\\n?)+)`, 'm'));
  return folded ? folded[1].replace(/^[ \t]+/gm, '').replace(/\s+/g, ' ').trim() : '';
}

const listRoot = root => fs.existsSync(root)
  ? fs.readdirSync(root).filter(e => fs.existsSync(path.join(root, e, 'SKILL.md')))
  : [];

// 区分真目录与链接；两者都算"已安装"
function topology(name) {
  const dirs = [];
  const links = [];
  for (const root of SCAN) {
    const p = path.join(root, name);
    if (!fs.existsSync(p)) continue;
    if (fs.lstatSync(p).isSymbolicLink()) links.push({ path: p, root, text: fs.readlinkSync(p) });
    else dirs.push({ path: p, root });
  }
  return { dirs, links };
}

// 用于读描述：优先真目录，其次链接
const sourceOf = t => t.dirs[0]?.path || t.links[0]?.path;

function cold() {
  const hot = new Set(manifest.hot);
  const seen = new Set();
  for (const f of manifest.families) for (const m of f.members) {
    if (hot.has(m)) throw new Error(`${m} 同时出现在 hot 与 families`);
    if (seen.has(m)) throw new Error(`${m} 在多个家族里重复登记`);
    seen.add(m);
  }
  return [...seen];
}

function cmdStatus() {
  const names = new Set();
  for (const r of SCAN) for (const n of listRoot(r)) names.add(n);
  console.log(`扫描根：${SCAN.length} 个；唯一技能：${names.size} 个`);
  for (const r of SCAN) console.log(`  ${r} ${listRoot(r).length} 项`);
  let forks = 0;
  let realDirs = 0;
  let links = 0;
  let tokens = 0;
  for (const n of names) {
    const t = topology(n);
    realDirs += t.dirs.length;
    links += t.links.length;
    const hashes = new Set([...t.dirs, ...t.links].map(d => sha1(fs.readFileSync(path.join(d.path, 'SKILL.md'), 'utf8'))));
    if (hashes.size > 1) { forks++; console.log(`  内容分叉：${n}（${hashes.size} 个版本）`); }
    tokens += est(frontmatter(path.join(sourceOf(t), 'SKILL.md'), 'description'));
  }
  console.log(`真目录 ${realDirs} 份、符号链接 ${links} 个；内容分叉 ${forks} 个`);
  console.log(`描述常驻合计 ≈ ${tokens} tokens/轮（预算 ${BUDGET_TOKENS}）`);
  if (check && tokens > BUDGET_TOKENS) {
    console.error(`error: 技能描述常驻 ${tokens} tokens/轮，超过预算 ${BUDGET_TOKENS}`);
    process.exit(1);
  }
  if (check && forks > 0) {
    console.error(`error: ${forks} 个技能在不同扫描根内容分叉；以真目录为准，其余根应只放符号链接`);
    process.exit(1);
  }
}

function cmdPlan() {
  const names = cold();
  let tokens = 0;
  const notes = [];
  for (const n of names) {
    const t = topology(n);
    if (!t.dirs.length && !t.links.length) { notes.push(`${n} 未安装，跳过`); continue; }
    if (t.dirs.length > 1) notes.push(`${n} 有 ${t.dirs.length} 份真目录（分叉：以第一份为规范，其余进 .variants）`);
    if (!t.dirs.length) notes.push(`${n} 真目录在扫描根之外，只删 ${t.links.length} 个链接`);
    tokens += est(frontmatter(path.join(sourceOf(t), 'SKILL.md'), 'description'));
  }
  console.log(`下架 ${names.length} 个冷技能 → 省 ≈${tokens} tokens/轮`);
  console.log('注册表写在 protocols/skills-registry.md（不进记忆语料、不常驻）→ 额外常驻 ≈0');
  console.log(`净变化 ≈−${tokens} tokens/轮`);
  if (notes.length) console.log(`需注意：\n  ${notes.join('\n  ')}`);
  for (const f of manifest.families) console.log(`  ${f.id}：${f.members.length} 个成员`);
}

function cmdApply() {
  const state = { moved: [], links: [], registry: REGISTRY };
  const memberPath = {};
  for (const n of cold()) {
    const t = topology(n);
    if (!t.dirs.length && !t.links.length) continue;
    if (t.dirs.length) {
      const [primary, ...rest] = t.dirs;
      const dest = path.join(ARCHIVE, n);
      state.moved.push({ name: n, from: primary.path, to: dest });
      memberPath[n] = path.join(dest, 'SKILL.md');
      for (const d of rest) state.moved.push({ name: n, from: d.path, to: path.join(ARCHIVE, '.variants', rootKey(d.root), n) });
    } else {
      memberPath[n] = path.join(fs.realpathSync(t.links[0].path), 'SKILL.md');
    }
    for (const l of t.links) state.links.push({ name: n, path: l.path, text: l.text });
  }
  for (const m of state.moved) console.log(`${write ? '移走真目录' : '[dry-run] 移走真目录'} ${m.from} -> ${m.to}`);
  for (const l of state.links) console.log(`${write ? '删链接' : '[dry-run] 删链接'} ${l.path} -> ${l.text}`);
  if (!write) {
    console.log(`\n演练：共 ${state.moved.length + state.links.length} 项。加 --write 才动文件`);
    return;
  }
  for (const m of state.moved) {
    fs.mkdirSync(path.dirname(m.to), { recursive: true });
    // 归档区已有同名目录（重新安装技能后又跑一次 apply 的常见情况）：旧归档先挪到
    // .variants/legacy-<date>/ 留底，否则 rename 到非空目录会 ENOTEMPTY 中断整轮。
    if (fs.existsSync(m.to)) {
      const legacy = path.join(ARCHIVE, '.variants', `legacy-${today()}`, path.relative(ARCHIVE, m.to));
      fs.mkdirSync(path.dirname(legacy), { recursive: true });
      fs.renameSync(m.to, legacy);
    }
    fs.renameSync(m.from, m.to);
  }
  for (const l of state.links) fs.unlinkSync(l.path);

  const lines = ['# 冷技能注册表（非常驻，按需读）', '',
    `生成于 ${today()}（\`node bin/skills.mjs apply --write\`）。这些技能已从各 agent 的技能扫描根下架，不再每轮常驻，内容完整保留。`,
    '', '命中下面任一触发词时：Read 对应 `SKILL.md` 全文，按其流程执行。恢复：`node bin/skills.mjs rollback --write`。',
    ''];
  for (const f of manifest.families) {
    lines.push(`## ${f.title}`, '', `触发词：${f.triggers}`, '');
    for (const n of f.members) {
      const p = memberPath[n];
      if (!p) { lines.push(`- \`${n}\`：未安装`); continue; }
      lines.push(`- \`${n}\` → \`${p}\`${fs.existsSync(p) ? '' : ' **（路径缺失，需人工检查）**'}`);
    }
    lines.push('');
  }
  fs.writeFileSync(REGISTRY, lines.join('\n'));
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
  const missing = Object.entries(memberPath).filter(([, p]) => !fs.existsSync(p)).map(([n]) => n);
  console.log(`\n已下架 ${state.moved.length} 份真目录、删除 ${state.links.length} 个链接`);
  console.log(`注册表：${REGISTRY}`);
  console.log(`路径自检：${missing.length ? `缺失 ${missing.length} 个 -> ${missing.join(', ')}` : '全部成员路径存在'}`);
}

function cmdRollback() {
  if (!fs.existsSync(STATE)) { console.error('无 state 文件，说明未执行过 apply --write'); process.exit(1); }
  const state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  for (const m of state.moved) {
    if (!write) { console.log(`[dry-run] 复原真目录 ${m.to} -> ${m.from}`); continue; }
    if (fs.existsSync(m.from)) { console.log(`  目标已存在，跳过 ${m.from}`); continue; }
    fs.mkdirSync(path.dirname(m.from), { recursive: true });
    fs.renameSync(m.to, m.from);
  }
  for (const l of state.links) {
    if (!write) { console.log(`[dry-run] 重建链接 ${l.path} -> ${l.text}`); continue; }
    if (fs.existsSync(l.path)) { console.log(`  链接已存在，跳过 ${l.path}`); continue; }
    fs.mkdirSync(path.dirname(l.path), { recursive: true });
    fs.symlinkSync(l.text, l.path);
  }
  if (!write) { console.log(`演练：共 ${state.moved.length + state.links.length} 项`); return; }
  if (fs.existsSync(state.registry)) fs.rmSync(state.registry);
  fs.rmSync(STATE);
  console.log(`已复原 ${state.moved.length} 份真目录、重建 ${state.links.length} 个链接，并删除注册表`);
}

const rawArgv = process.argv.slice(2).filter((a, i, arr) => {
  if (a.startsWith('--profile')) return false;
  if (i > 0 && arr[i - 1] === '--profile') return false;
  return true;
});
const cmd = rawArgv[0] || 'status';
if (cmd === 'status') cmdStatus();
else if (cmd === 'plan') cmdPlan();
else if (cmd === 'apply') cmdApply();
else if (cmd === 'rollback') cmdRollback();
else { console.log('用法：hippo-skills <status|plan|apply|rollback> [--write]（全局参数 --profile）'); process.exit(1); }
