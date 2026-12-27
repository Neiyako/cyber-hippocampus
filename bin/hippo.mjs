#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import {
  resolveContext,
  ensureProfile,
  listProfiles,
  readJson,
  writeJsonAtomic,
  sealProfile,
  unsealVault,
  profileKeyPath,
  humanBytes,
} from './lib/core.mjs';

const CTX = resolveContext();
const ROOT = CTX.ROOT;
const PROFILE = CTX.PROFILE;
const PROFILE_DIR = CTX.PROFILE_DIR;
const MEM_DIR = CTX.MEM_DIR;
const INDEX_FILE = CTX.INDEX_FILE;
const GOLDEN_FILE = CTX.GOLDEN_FILE;
const NOTES_DIR = CTX.NOTES_DIR;

const TYPE_ORDER = ['user', 'feedback', 'project', 'reference'];
const TYPES = new Set(TYPE_ORDER);
const STATUSES = new Set(['active', 'stale', 'superseded', 'merged', 'archived']);
const SECRET_RE = /(sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;
const BEGIN = '<!-- hippo:begin -->';
const END = '<!-- hippo:end -->';
const FIELD_WEIGHTS = { name: 2, title: 3, description: 6, tags: 4, aliases: 4, body: 1 };
const CJK_STOP = new Set('的了是在有和与及或就都而吗呢吧啊呀哦嗯你我的他她它这那哪个些么怎什如何为以于对把被让给从到后前里中上下请帮要会能可需用一不没很更最再又还只做走想说'.split(''));
const LATIN_STOP = new Set(['the', 'a', 'an', 'is', 'are', 'to', 'of', 'and', 'or', 'in', 'on', 'for', 'how', 'what', 'do', 'does', 'i', 'we', 'you', 'it', 'this', 'that', 'with', 'can', 'be', 'my', 'me', 'our']);
const TARGETS = {
  claude: { user: '.claude/CLAUDE.md', project: 'CLAUDE.md' },
  codex: { user: '.codex/AGENTS.md', project: 'AGENTS.md' },
  qoder: { user: '.qoder-cn/AGENTS.md', project: 'AGENTS.md' },
  zcode: { user: '.zcode/AGENTS.md', project: 'AGENTS.md' },
  dsh: { user: '.dsh/AGENTS.md', project: 'AGENTS.md' },
};

function die(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

function toPosix(file) {
  return file.split(path.sep).join('/');
}

function displayPath(file) {
  const home = os.homedir();
  return file.startsWith(home) ? `~${file.slice(home.length)}` : file;
}

function estimateTokens(text) {
  if (!text) return 0;
  const cjk = (text.match(/[\u3400-\u9fff]/g) || []).length;
  return Math.round(cjk * 0.9 + (text.length - cjk) / 3.5);
}

function fmtTokens(count) {
  return count >= 1000 ? `${(count / 1000).toFixed(1)}k` : `${count}`;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function parseArgs(args) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
}

function parseFrontmatter(text) {
  if (!text.startsWith('---')) return null;
  const end = text.indexOf('\n---', 3);
  if (end === -1) return null;
  const raw = text.slice(3, end).replace(/^\r?\n/, '');
  let body = text.slice(end + 4);
  if (body.startsWith('\r\n')) body = body.slice(2);
  else if (body.startsWith('\n')) body = body.slice(1);
  const data = {};
  for (const line of raw.split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if (value.startsWith('[') && value.endsWith(']')) {
      value = value
        .slice(1, -1)
        .split(/[,，]/)
        .map(item => item.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean);
    } else if (value === 'true' || value === 'false') {
      value = value === 'true';
    } else {
      value = value.replace(/^["']|["']$/g, '');
    }
    data[key] = value;
  }
  return { data, body };
}

function walkMemory(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('_') || entry.name === 'MEMORY.md' || entry.name === 'sessions') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walkMemory(full));
    else if (entry.name.endsWith('.md')) files.push(full);
  }
  return files;
}

function relId(file) {
  return toPosix(path.relative(MEM_DIR, file));
}

function loadMemories() {
  if (!fs.existsSync(MEM_DIR)) die(`找不到记忆目录：${MEM_DIR}`);
  return walkMemory(MEM_DIR)
    .map(file => {
      const text = fs.readFileSync(file, 'utf8');
      const frontmatter = parseFrontmatter(text);
      if (!frontmatter) return { id: relId(file), file, invalid: true, data: {}, body: text };
      return { id: relId(file), file, invalid: false, data: frontmatter.data, body: frontmatter.body };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

function tokenize(text) {
  const source = String(text).toLowerCase();
  const tokens = [];
  for (const match of source.matchAll(/[a-z0-9][a-z0-9._+#-]*/g)) {
    const token = match[0].replace(/[._+#-]+$/, '');
    if (token && !LATIN_STOP.has(token)) tokens.push(token);
  }
  for (const run of source.match(/[\u3400-\u9fff]+/g) || []) {
    if (run.length === 1) {
      if (!CJK_STOP.has(run)) tokens.push(run);
      continue;
    }
    for (let i = 0; i < run.length - 1; i++) {
      const bigram = run.slice(i, i + 2);
      if (CJK_STOP.has(bigram[0]) && CJK_STOP.has(bigram[1])) continue;
      // 跨词伪二元组：虚词开头/结尾的混搭 bigram（如「的科」来自"方向的科研"）只制造字面噪声，
      // 不对应任何真实语义词，直接丢弃（2026-10-31 负样本「科幻电影」实测误召回根因）。
      if (CJK_STOP.has(bigram[0]) || CJK_STOP.has(bigram[1])) continue;
      tokens.push(bigram);
    }
  }
  return tokens;
}

function buildSearchIndex(docs) {
  const entries = [];
  for (const doc of docs) {
    if (doc.invalid) continue;
    const fields = {
      name: String(doc.data.name || ''),
      title: String(doc.data.title || ''),
      description: String(doc.data.description || ''),
      tags: Array.isArray(doc.data.tags) ? doc.data.tags.join(' ') : String(doc.data.tags || ''),
      aliases: Array.isArray(doc.data.aliases) ? doc.data.aliases.join(' ') : String(doc.data.aliases || ''),
      body: doc.body || '',
    };
    const tokens = [];
    for (const [field, text] of Object.entries(fields)) {
      const weight = FIELD_WEIGHTS[field];
      for (const token of tokenize(text)) {
        for (let i = 0; i < weight; i++) tokens.push(token);
      }
    }
    entries.push({ doc, tokens, len: tokens.length, status: String(doc.data.status || 'active') });
  }
  const df = new Map();
  for (const entry of entries) {
    for (const token of new Set(entry.tokens)) df.set(token, (df.get(token) || 0) + 1);
  }
  const avgdl = entries.reduce((sum, entry) => sum + entry.len, 0) / Math.max(1, entries.length);

  // 词频表与倒排表在建树时算一次。entry.tokens 之后不再变化，
  // 放在 search 里重建会让每次查询付 O(语料 token 总数)，且随库规模线性劣化。
  // 倒排只收 active/stale（search 本来就跳过其余状态），命中候选集而非全库。
  const postings = new Map();
  for (const entry of entries) {
    if (entry.status !== 'active' && entry.status !== 'stale') continue;
    const tf = new Map();
    for (const token of entry.tokens) tf.set(token, (tf.get(token) || 0) + 1);
    entry.tf = tf;
    entry.penalty = entry.status === 'stale' ? 0.7 : 1;
    for (const token of tf.keys()) {
      let list = postings.get(token);
      if (!list) postings.set(token, (list = []));
      list.push(entry);
    }
  }
  return { entries, postings, df, avgdl, N: entries.length };
}

function search(index, query, k = 3) {
  const queryTokens = tokenize(query);
  // 外层按查询词、内层按候选文档：同一文档的加分顺序与全库扫描版一致，
  // 浮点累加次序不变，因此分数逐位相同。
  const scored = new Map();
  for (const token of queryTokens) {
    const list = index.postings.get(token);
    if (!list) continue;
    const df = index.df.get(token) || 0;
    const idf = Math.log(1 + (index.N - df + 0.5) / (df + 0.5));
    for (const entry of list) {
      const freq = entry.tf.get(token);
      const denom = freq + 1.2 * (1 - 0.6 + 0.6 * (entry.len / index.avgdl));
      scored.set(entry, (scored.get(entry) || 0) + (idf * (freq * 2.2)) / denom);
    }
  }
  const results = [];
  for (const [entry, raw] of scored) {
    const score = raw * entry.penalty;
    if (score > 0) results.push({ doc: entry.doc, score });
  }
  results.sort((a, b) => b.score - a.score || a.doc.id.localeCompare(b.doc.id));
  return results.slice(0, k);
}function searchVariants(index, queries, k = 3) {
  // 变体查询各取 top-k，按名次轮转合并去重：不把不同说法的分数硬比大小，
  // 避免某个说法的高分把另一个说法唯一命中的条目挤出候选。
  const lists = queries.map(query => search(index, query, k));
  const seen = new Set();
  const results = [];
  for (let rank = 0; rank < k; rank++) {
    for (const list of lists) {
      const result = list[rank];
      if (result && !seen.has(result.doc.id)) {
        seen.add(result.doc.id);
        results.push(result);
      }
    }
  }
  return results;
}

function sanitizeTopic(topic) {
  const clean = String(topic).trim().replace(/[^\w\u4e00-\u9fff-]+/g, '-').replace(/^-+|-+$/g, '');
  return clean || 'general';
}

function markdownPath(rel) {
  // 空格、括号、井号、问号在 Markdown 链接里会截断目标；逐段百分号编码，保留 / 与 ..
  const encode = part => encodeURIComponent(part)
    .replace(/[!'()*]/g, ch => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
  return toPosix(rel)
    .split('/')
    .map(part => (part === '..' || part === '.' ? part : encode(part)))
    .join('/');
}

function generateIndex(docs, split = false) {
  const active = docs.filter(doc => !doc.invalid && doc.data.status === 'active');
  const files = new Map();
  if (!split) {
    const lines = ['# 记忆索引', '', '> 由 `hippo index` 生成，勿手改。只列 active 记忆，触发词在每行描述里。', ''];
    for (const type of TYPE_ORDER) {
      const group = active
        .filter(doc => doc.data.type === type)
        .sort((a, b) => String(a.data.name).localeCompare(String(b.data.name)));
      if (!group.length) continue;
      lines.push(`## ${type}`, '');
      for (const doc of group) {
        const link = markdownPath(path.relative(MEM_DIR, doc.file));
        lines.push(`- [${doc.data.title || doc.data.name}](${link}) — ${doc.data.description || ''}`);
      }
      lines.push('');
    }
    lines.push(`> 共 ${active.length} 条 active 记忆。`);
    files.set('MEMORY.md', lines.join('\n') + '\n');
    return files;
  }

  const groups = new Map();
  for (const doc of active) {
    const topic = sanitizeTopic(doc.data.topic || 'general');
    if (!groups.has(topic)) groups.set(topic, []);
    groups.get(topic).push(doc);
  }
  const topics = [...groups.keys()].sort();
  for (const topic of topics) {
    const group = groups
      .get(topic)
      .sort((a, b) => String(a.data.name).localeCompare(String(b.data.name)));
    const lines = [`# 记忆索引：${topic}`, '', '> 由 `hippo index --split` 生成，勿手改。', ''];
    for (const doc of group) {
      const link = markdownPath(path.relative(MEM_DIR, doc.file));
      lines.push(`- [${doc.data.title || doc.data.name}](../${link}) — ${doc.data.description || ''}`);
    }
    files.set(`_index/${topic}.md`, lines.join('\n') + '\n');
  }
  const root = ['# 记忆索引（主题）', '', '> 由 `hippo index --split` 生成，勿手改。先匹配主题，再读子索引。', ''];
  for (const topic of topics) {
    const group = groups.get(topic);
    const tags = [...new Set(group.flatMap(doc => (Array.isArray(doc.data.tags) ? doc.data.tags : [])))]
      .slice(0, 12)
      .join('、');
    root.push(`- [${topic}](_index/${topic}.md) — ${tags}（${group.length} 条）`);
  }
  root.push('', `> 共 ${active.length} 条 active 记忆，${topics.length} 个主题。`);
  files.set('MEMORY.md', root.join('\n') + '\n');
  return files;
}

function writeIndexFiles(files, check) {
  let drifted = false;
  for (const [rel, content] of files) {
    const target = rel === 'MEMORY.md' ? INDEX_FILE : path.join(MEM_DIR, rel);
    const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
    if (current === content) continue;
    drifted = true;
    if (check) {
      console.log(`drift: ${displayPath(target)}`);
    } else {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
  }
  return drifted;
}

function cmdIndex(flags) {
  const docs = loadMemories();
  const split = Boolean(flags.split);
  const files = generateIndex(docs, split);
  if (flags.check) {
    const drifted = writeIndexFiles(files, true);
    if (drifted) {
      console.log('索引与记忆文件不同步，运行 node bin/hippo.mjs index 重新生成');
      process.exit(1);
    }
    console.log('索引已同步');
    return;
  }
  writeIndexFiles(files, false);
  if (!split) {
    const subIndex = path.join(MEM_DIR, '_index');
    if (fs.existsSync(subIndex)) fs.rmSync(subIndex, { recursive: true, force: true });
  }
  const active = docs.filter(doc => !doc.invalid && doc.data.status === 'active').length;
  console.log(`索引已生成：${active} 条 active 记忆${split ? '（主题模式）' : ''}`);
}

function cmdSearch(positional, flags) {
  const query = positional.join(' ').trim();
  if (!query) die('用法：hippo search "<query>" [--k 5] [--json] [--variants "说法1|说法2"]');
  const k = Math.max(1, Number(flags.k) || 3);
  const docs = loadMemories();
  const index = buildSearchIndex(docs);
  const variants = typeof flags.variants === 'string'
    ? flags.variants.split('|').map(item => item.trim()).filter(Boolean)
    : [];
  const results = variants.length ? searchVariants(index, [query, ...variants], k) : search(index, query, k);
  if (flags.json) {
    console.log(
      JSON.stringify(
        results.map(result => ({
          id: result.doc.id,
          score: Number(result.score.toFixed(3)),
          title: result.doc.data.title,
          description: result.doc.data.description,
          status: result.doc.data.status,
        })),
        null,
        2,
      ),
    );
    return;
  }
  if (!results.length) {
    console.log('无命中');
    return;
  }
  results.forEach((result, i) => {
    const snippet = result.doc.body.replace(/[#>*`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
    console.log(`${i + 1}. [${result.score.toFixed(2)}] ${result.doc.id}`);
    console.log(`   ${result.doc.data.title || ''} — ${result.doc.data.description || ''}`);
    if (snippet) console.log(`   ${snippet}`);
  });
}

function daysSince(dateString) {
  const timestamp = Date.parse(dateString);
  if (Number.isNaN(timestamp)) return null;
  return Math.floor((Date.now() - timestamp) / 86400000);
}

function cmdLint() {
  const docs = loadMemories();
  const errors = [];
  const warnings = [];
  const names = new Map();
  const descriptions = new Map();

  for (const doc of docs) {
    if (doc.invalid) {
      errors.push(`${doc.id}: 缺少合法 frontmatter`);
      continue;
    }
    const data = doc.data;
    for (const key of ['name', 'title', 'description', 'type', 'scope', 'status', 'created', 'updated']) {
      if (!data[key]) errors.push(`${doc.id}: 缺少字段 ${key}`);
    }
    if (data.name && data.name !== path.basename(doc.file, '.md')) {
      errors.push(`${doc.id}: name 与文件名不一致（${data.name}）`);
    }
    if (data.type && !TYPES.has(data.type)) errors.push(`${doc.id}: 非法 type ${data.type}`);
    if (data.status && !STATUSES.has(data.status)) errors.push(`${doc.id}: 非法 status ${data.status}`);
    // 溯源与时效：审计发现 source/review_by 只在模板里建议，没人写也不报错，
    // 过期记忆与无来源记忆因此可以长期挂在索引里冒充事实。
    if (data.status === 'active') {
      if (!data.source) errors.push(`${doc.id}: active 记忆缺少 source，无法追溯与复核（铁律 2）`);
      if (['project', 'reference'].includes(data.type) && !data.review_by) {
        errors.push(`${doc.id}: ${data.type} 类记忆易过期，必须给 review_by（YYYY-MM-DD）`);
      }
      if (data.review_by) {
        const due = Date.parse(data.review_by);
        if (Number.isNaN(due)) errors.push(`${doc.id}: review_by 不是合法日期：${data.review_by}`);
        else if (due < Date.now()) warnings.push(`${doc.id}: review_by ${data.review_by} 已到期，须复核或改 status: stale`);
      }
    }
    if (['superseded', 'merged'].includes(data.status) && !data.superseded_by) {
      errors.push(`${doc.id}: status=${data.status} 却缺 superseded_by，无法证明旧记忆已被接续`);
    }
    if (data.description) {
      const length = String(data.description).length;
      if (length > 160) errors.push(`${doc.id}: description ${length} 字符，超过 160`);
      if (length < 12) warnings.push(`${doc.id}: description 过短，检索命中率可能不足`);
    }
    if (data.title && data.description && data.title === data.description) {
      warnings.push(`${doc.id}: title 与 description 相同，缺少触发词`);
    }
    if (data.aliases !== undefined && !Array.isArray(data.aliases)) {
      errors.push(`${doc.id}: aliases 必须是数组，如 aliases: [口语说法, 另一种说法]`);
    } else if (Array.isArray(data.aliases)) {
      if (data.aliases.length > 12) {
        errors.push(`${doc.id}: aliases ${data.aliases.length} 条，超过 12，别名过多会稀释检索权重`);
      }
      for (const alias of data.aliases) {
        if (typeof alias !== 'string' || alias.trim().length < 2) {
          errors.push(`${doc.id}: aliases 含空值或过短条目`);
        } else if (alias.length > 40) {
          errors.push(`${doc.id}: alias 超过 40 字符：${alias.slice(0, 20)}…`);
        }
      }
    } else if (data.status === 'active') {
      warnings.push(`${doc.id}: active 记忆没有 aliases，口语改述容易漏检`);
    }
    if (names.has(data.name)) errors.push(`${doc.id}: 重复 name（与 ${names.get(data.name)}）`);
    names.set(data.name, doc.id);
    const normalized = String(data.description || '').replace(/[\s，,。；;：:、—]/g, '');
    if (normalized && descriptions.has(normalized)) {
      warnings.push(`${doc.id}: description 与 ${descriptions.get(normalized)} 几乎重复`);
    }
    descriptions.set(normalized, doc.id);
    const raw = fs.readFileSync(doc.file, 'utf8');
    if (SECRET_RE.test(raw)) errors.push(`${doc.id}: 疑似密钥或私钥，立即删除`);
    const lineCount = doc.body.split('\n').length;
    if (lineCount > 120) warnings.push(`${doc.id}: 正文 ${lineCount} 行，超过 120 行，建议拆分`);
    const age = daysSince(data.updated);
    if (age !== null && age > 180) warnings.push(`${doc.id}: 已 ${age} 天未更新`);
  }

  if (!fs.existsSync(INDEX_FILE)) {
    errors.push('memory/MEMORY.md 不存在，运行 node bin/hippo.mjs index');
  } else {
    const current = fs.readFileSync(INDEX_FILE, 'utf8');
    const single = generateIndex(docs, false).get('MEMORY.md');
    const splitFiles = generateIndex(docs, true);
    const splitMatches =
      current === splitFiles.get('MEMORY.md') &&
      [...splitFiles.entries()]
        .filter(([rel]) => rel !== 'MEMORY.md')
        .every(([rel, content]) => {
          const target = path.join(MEM_DIR, rel);
          return fs.existsSync(target) && fs.readFileSync(target, 'utf8') === content;
        });
    if (current !== single && !splitMatches) {
      errors.push('memory/MEMORY.md 与记忆文件不同步，运行 node bin/hippo.mjs index');
    }
  }

  for (const error of errors) console.log(`ERROR ${error}`);
  for (const warning of warnings) console.log(`WARN  ${warning}`);
  console.log(`lint: ${docs.length} 条记忆，${errors.length} error，${warnings.length} warning`);
  if (errors.length) process.exit(1);
}

function cmdEval(flags) {
  const goldenFile = flags.file ? path.resolve(flags.file) : GOLDEN_FILE;
  if (!fs.existsSync(goldenFile)) die(`找不到评测集：${goldenFile}`);
  const cases = fs
    .readFileSync(goldenFile, 'utf8')
    .split('\n')
    .map((line, index) => {
      const trimmed = line.trim();
      if (!trimmed) return null;
      try {
        return { ...JSON.parse(trimmed), _line: index + 1 };
      } catch {
        return die(`golden.jsonl 第 ${index + 1} 行不是合法 JSON`);
      }
    })
    .filter(Boolean);
  const docs = loadMemories();
  const ids = new Set(docs.filter(doc => !doc.invalid).map(doc => doc.id));
  const index = buildSearchIndex(docs);
  const k = Math.max(1, Number(flags.k) || 3);
  const minScore = Number(flags['min-score'] || 3.5);

  let positives = 0;
  let hit1 = 0;
  let hitK = 0;
  let mrr = 0;
  let falsePositive = 0;
  let negatives = 0;
  let abstained = 0;
  const records = [];

  for (const testCase of cases) {
    for (const expected of testCase.expect || []) {
      if (!ids.has(expected)) die(`golden.jsonl 第 ${testCase._line} 行引用了不存在的记忆：${expected}`);
    }
    const results = search(index, testCase.q, k);
    const topIds = results.map(result => result.doc.id);
    const scores = results.map(result => result.score.toFixed(2));

    if (Array.isArray(testCase.expect) && testCase.expect.length) {
      positives++;
      const rank = topIds.findIndex(id => testCase.expect.includes(id)) + 1;
      const forbid = testCase.forbid || [];
      const forbiddenTop = Boolean(topIds[0] && forbid.includes(topIds[0]));
      if (rank === 1 && !forbiddenTop) hit1++;
      if (rank >= 1 && rank <= k && !forbiddenTop) hitK++;
      if (rank >= 1) mrr += 1 / rank;
      if (forbiddenTop) falsePositive++;
      const passed = rank >= 1 && rank <= k && !forbiddenTop;
      let reason = '';
      if (rank === 0 || rank > k) reason = 'expected not in top-k';
      else if (forbiddenTop) reason = 'forbidden ranked #1';
      records.push({ testCase, topIds, scores, passed, reason });
    } else {
      negatives++;
      const top = results[0];
      const threshold = testCase.maxScore === undefined ? minScore : Number(testCase.maxScore);
      const passed = !top || top.score < threshold;
      if (passed) abstained++;
      records.push({
        testCase,
        topIds,
        scores,
        passed,
        reason: passed ? '' : `negative did not abstain (top ${top.score.toFixed(2)} >= ${threshold})`,
      });
    }
  }

  const rate = (numerator, denominator) => (denominator ? numerator / denominator : 1);
  const hit1Rate = rate(hit1, positives);
  const hitKRate = rate(hitK, positives);
  const mrrRate = rate(mrr, positives);
  const fpRate = rate(falsePositive, positives);
  const abstainRate = rate(abstained, negatives);
  const minHit = Number(flags['min-hit'] || 0.95);
  const maxFp = Number(flags['max-fp'] || 0.02);
  const minAbstain = Number(flags['min-abstain'] || 0.9);
  const pass = hitKRate >= minHit && fpRate <= maxFp && (negatives === 0 || abstainRate >= minAbstain);
  const pct = value => `${(value * 100).toFixed(1)}%`;

  console.log(`评测集：${cases.length} 条（正向 ${positives}，负向 ${negatives}）`);
  console.log(`Hit@1   ${pct(hit1Rate)}  (${hit1}/${positives})`);
  console.log(`Hit@${k}   ${pct(hitKRate)}  (${hitK}/${positives})  门槛 ≥${pct(minHit)}  ${hitKRate >= minHit ? 'PASS' : 'FAIL'}`);
  console.log(`MRR     ${mrrRate.toFixed(3)}`);
  console.log(`误采纳  ${pct(fpRate)}  (${falsePositive}/${positives})  门槛 ≤${pct(maxFp)}  ${fpRate <= maxFp ? 'PASS' : 'FAIL'}`);
  if (negatives) {
    console.log(`弃权    ${pct(abstainRate)}  (${abstained}/${negatives})  门槛 ≥${pct(minAbstain)}  ${abstainRate >= minAbstain ? 'PASS' : 'FAIL'}`);
  }

  if (flags.verbose) {
    console.log('\n明细：');
    for (const record of records) {
      console.log(`${record.passed ? '✓' : '✗'} [${record.testCase._line}] ${record.testCase.q}`);
      if (record.topIds.length) {
        console.log(`   top: ${record.topIds.slice(0, k).join(' | ')}`);
        console.log(`   score: ${record.scores.slice(0, k).join(' | ')}`);
      }
    }
  }

  const failures = records.filter(record => !record.passed);
  if (failures.length) {
    console.log(`\n失败 ${failures.length} 条：`);
    for (const failure of failures) {
      console.log(`- [${failure.testCase._line}] ${failure.testCase.q}`);
      console.log(`  期望：${(failure.testCase.expect || []).join(', ') || '(无)'}  实际：${failure.topIds.join(', ')}  分数：${failure.scores.join(', ')}`);
      console.log(`  原因：${failure.reason}`);
    }
  }

  console.log(`\n结果：${pass ? 'PASS' : 'FAIL'}`);
  if (!pass) process.exit(1);
}

function cmdStats() {
  const docs = loadMemories();
  const valid = docs.filter(doc => !doc.invalid);
  const active = valid.filter(doc => doc.data.status === 'active');
  const counts = TYPE_ORDER.map(type => `${type} ${active.filter(doc => doc.data.type === type).length}`).join('，');
  const fullText = active.map(doc => fs.readFileSync(doc.file, 'utf8')).join('\n');
  const constitutionPath = path.join(ROOT, 'AGENTS.md');
  const constitution = fs.existsSync(constitutionPath) ? fs.readFileSync(constitutionPath, 'utf8') : '';
  const protocolsDir = path.join(ROOT, 'protocols');
  const protocols = fs.existsSync(protocolsDir)
    ? fs
        .readdirSync(protocolsDir)
        .filter(file => file.endsWith('.md'))
        .map(file => fs.readFileSync(path.join(protocolsDir, file), 'utf8'))
        .join('\n')
    : '';
  const indexText = fs.existsSync(INDEX_FILE) ? fs.readFileSync(INDEX_FILE, 'utf8') : '';
  const resident = estimateTokens(constitution) + estimateTokens(indexText);
  const full = estimateTokens(constitution) + estimateTokens(protocols) + estimateTokens(fullText);
  const indexLines = indexText.split('\n').filter(line => line.startsWith('- ')).length;

  console.log(`记忆：${active.length} 条 active / ${valid.length} 条（${counts}）`);
  console.log(`常驻：AGENTS ${fmtTokens(estimateTokens(constitution))} + 索引 ${fmtTokens(estimateTokens(indexText))} = ${fmtTokens(resident)} tokens`);
  console.log(`全量：协议 + 全部记忆 = ${fmtTokens(full)} tokens`);
  console.log(`节省：${full > 0 ? ((1 - resident / full) * 100).toFixed(0) : 0}%（只算常驻部分）`);
  console.log(`索引：${indexLines} 行，${fmtTokens(estimateTokens(indexText))} tokens${indexLines > 60 || estimateTokens(indexText) > 5000 ? '（超过预算，建议 index --split）' : ''}`);
}

// 常驻块唯一来源：governance/rules/resident.md（check_rules.py 核对预算、回潮与漂移）
// 这里只做占位替换，不再写第二份副本——此前适配块与模板各写一份，改一处另一处照旧。
const RULES_FILE = path.join(ROOT, 'governance', 'rules', 'resident.md');

function adapterBlock(canon) {
  if (!fs.existsSync(RULES_FILE)) die(`缺少常驻规则模板：${displayPath(RULES_FILE)}`);
  const base = PROFILE === 'default' ? canon : path.join(canon, 'profiles', PROFILE);
  return fs.readFileSync(RULES_FILE, 'utf8').trim().replaceAll('{{base}}', displayPath(base));
}

function upsertBlock(content, block) {
  const begin = content.indexOf(BEGIN);
  const end = content.indexOf(END);
  if (begin !== -1 && end > begin) return content.slice(0, begin) + block + content.slice(end + END.length);
  return `${content.trim() ? `${content.replace(/\s*$/, '')}\n\n` : ''}${block}\n`;
}

function copyCanon(destination, dry, link) {
  if (path.resolve(destination) === ROOT) return;
  let exists = false;
  try {
    fs.lstatSync(destination);
    exists = true;
  } catch {
    exists = false;
  }
  if (exists) {
    if (link) {
      const stat = fs.lstatSync(destination);
      const target = stat.isSymbolicLink() ? path.resolve(path.dirname(destination), fs.readlinkSync(destination)) : null;
      if (target === ROOT) {
        console.log(`中枢已链接到 ${displayPath(destination)}`);
        return;
      }
      die(`目标已存在且不是指向本仓库的链接：${displayPath(destination)}。请先移走再试`);
    }
    if (!fs.existsSync(path.join(destination, 'AGENTS.md'))) {
      die(`目标已存在但不是记忆中枢：${displayPath(destination)}，已停止`);
    }
    console.log(`中枢已存在，跳过复制（不覆盖已有记忆）：${displayPath(destination)}`);
    console.log('提示：这里不会刷新已有副本；仓库有更新时请用 --link，或手动同步该目录');
    return;
  }
  if (dry) {
    console.log(`[dry-run] ${link ? '链接' : '复制'}中枢：${displayPath(ROOT)} -> ${displayPath(destination)}`);
    return;
  }
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  if (link) {
    fs.symlinkSync(ROOT, destination, 'dir');
    console.log(`中枢已链接到 ${displayPath(destination)} -> ${displayPath(ROOT)}`);
    return;
  }
  fs.cpSync(ROOT, destination, {
    recursive: true,
    filter: source => !['.git', 'node_modules', 'tmp', '.DS_Store', 'profiles', 'keys', 'vaults', 'trash', 'hub.json'].includes(path.basename(source)),
  });
  console.log(`中枢已复制到 ${displayPath(destination)}`);
}

function cmdInstall(flags) {
  const targetArg = String(flags.target || 'all');
  const scope = String(flags.scope || 'user');
  const dry = Boolean(flags['dry-run']);
  const link = Boolean(flags.link);
  if (!['user', 'project'].includes(scope)) die('--scope 只能是 user 或 project');
  if (scope === 'project' && path.resolve(process.cwd()) === ROOT) {
    die('当前目录就是记忆中枢本身；项目级 install 会改写宪法。请到目标项目目录运行，或改 user scope');
  }
  const targets = targetArg === 'all' ? Object.keys(TARGETS) : [targetArg];
  if (!targets.every(target => TARGETS[target])) die(`未知 target：${targetArg}（可选 claude/codex/qoder/zcode/dsh/all）`);

  let canon;
  if (scope === 'user') {
    canon = path.join(os.homedir(), '.hippo');
    copyCanon(canon, dry, link);
  } else {
    canon = flags.canon ? path.resolve(flags.canon) : path.join(os.homedir(), '.hippo');
    if (!fs.existsSync(path.join(canon, 'AGENTS.md'))) {
      die(`找不到记忆中枢：${displayPath(canon)}。先运行 --scope user，或传 --canon <路径>`);
    }
  }

  const block = adapterBlock(canon);
  const written = new Set();
  for (const target of targets) {
    const rel = TARGETS[target][scope];
    const file = path.resolve(scope === 'user' ? path.join(os.homedir(), rel) : path.join(process.cwd(), rel));
    if (written.has(file)) {
      console.log(`${target}: 与已写入文件相同，跳过 ${displayPath(file)}`);
      continue;
    }
    written.add(file);
    if (dry) {
      console.log(`[dry-run] ${target}: 注入 ${displayPath(file)}`);
      continue;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const previous = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    fs.writeFileSync(file, upsertBlock(previous, block));
    console.log(`${target}: 已注入 ${displayPath(file)}`);
  }

  if (scope === 'user' && (targets.includes('qoder') || targets.includes('zcode'))) {
    console.log('提示：Qoder/ZCode 的全局 AGENTS.md 支持未验证；建议再执行 --scope project 在项目内注入。');
  }
  if (scope === 'project' && (targets.includes('qoder') || targets.includes('codex') || targets.includes('zcode'))) {
    console.log('提示：项目级 AGENTS.md 已覆盖 Codex/Qoder/ZCode；Claude Code 使用 CLAUDE.md。');
  }
}

function cmdNew(positional) {
  const [type, slug] = positional;
  if (!TYPES.has(type) || !slug) die('用法：hippo new <user|feedback|project|reference> <kebab-slug>');
  const dir = path.join(MEM_DIR, type);
  const file = path.join(dir, `${slug}.md`);
  if (fs.existsSync(file)) die(`已存在：${displayPath(file)}`);
  const date = today();
  const content = `---\nname: ${slug}\ntitle: 待填写标题\ndescription: 当用户提到 触发词A、触发词B 时使用——待填写一句话结论\ntype: ${type}\nscope: global\nstatus: active\ntags: []\nconfidence: 0.8\ncreated: ${date}\nupdated: ${date}\nsource: 待填写\n---\n\n待填写事实。\n\n**Why:** 待填写。\n\n**How to apply:** 待填写。\n`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, content);
  console.log(`已创建 ${toPosix(path.relative(ROOT, file))}；填好后运行 node bin/hippo.mjs index`);
}

function cmdInit(flags) {
  const description = typeof flags.description === 'string' ? flags.description : '';
  const existed = fs.existsSync(CTX.INDEX_FILE);
  ensureProfile(CTX, { description });
  console.log(`profile ${PROFILE} 已就绪：${displayPath(PROFILE_DIR)}`);
  console.log(`  记忆目录：${displayPath(MEM_DIR)}`);
  console.log(`  长文本笔记：${displayPath(NOTES_DIR)}`);
  console.log(existed ? '  索引已存在（未覆盖已有记忆）' : '  索引已创建');
  if (flags.json) console.log(JSON.stringify({ profile: PROFILE, profileDir: PROFILE_DIR, hub: CTX.HUB }));
}

function cmdProfile(positional, flags) {
  const [action, name] = positional;
  if (!action || action === 'list') {
    const active = readJson(CTX.HUB_CONFIG_FILE, {})?.activeProfile || 'default';
    console.log(`中枢：${displayPath(CTX.HUB)}`);
    for (const p of listProfiles(CTX.HUB)) {
      const dir = p === 'default' ? CTX.HUB : path.join(CTX.HUB, 'profiles', p);
      console.log(`  ${p === active ? '*' : ' '} ${p}  ${displayPath(dir)}`);
    }
    return;
  }
  if (action === 'show') {
    const cfg = readJson(path.join(PROFILE_DIR, 'profile.json'), {}) || {};
    console.log(JSON.stringify({ profile: PROFILE, dir: PROFILE_DIR, config: cfg }, null, 2));
    return;
  }
  if (action === 'use') {
    if (!name) die('用法：hippo profile use <name>');
    const names = listProfiles(CTX.HUB);
    if (!names.includes(name)) die(`profile 不存在：${name}（可用：${names.join(', ')}）`);
    const cfg = readJson(CTX.HUB_CONFIG_FILE, {}) || {};
    cfg.activeProfile = name;
    cfg.schema = 'hippo-hub-v1';
    writeJsonAtomic(CTX.HUB_CONFIG_FILE, cfg);
    console.log(`默认 profile 已切换为 ${name}`);
    return;
  }
  if (action === 'create') {
    if (!name) die('用法：hippo profile create <name>');
    const target = resolveContext({ profile: name });
    ensureProfile(target, { description: typeof flags.description === 'string' ? flags.description : '' });
    console.log(`已创建 profile ${name}：${displayPath(target.PROFILE_DIR)}`);
    return;
  }
  if (action === 'remove') {
    if (!name || name === 'default') die('用法：hippo profile remove <name>（不能删除 default）');
    const dir = path.join(CTX.HUB, 'profiles', name);
    if (!fs.existsSync(dir)) die(`profile 不存在：${name}`);
    const trash = path.join(CTX.TRASH_DIR, `${name}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    fs.mkdirSync(path.dirname(trash), { recursive: true, mode: 0o700 });
    fs.renameSync(dir, trash);
    const cfg = readJson(CTX.HUB_CONFIG_FILE, {}) || {};
    if (cfg.activeProfile === name) { cfg.activeProfile = 'default'; writeJsonAtomic(CTX.HUB_CONFIG_FILE, cfg); }
    console.log(`profile ${name} 已移入回收站（未删除）：${displayPath(trash)}`);
    return;
  }
  die(`未知 profile 子命令：${action}（list|show|use|create|remove）`);
}

function cmdSeal(flags) {
  if (!fs.existsSync(PROFILE_DIR)) die(`profile 目录不存在：${displayPath(PROFILE_DIR)}（先运行 hippo init）`);
  const result = sealProfile(CTX, {
    out: typeof flags.out === 'string' ? flags.out : undefined,
    key: typeof flags.key === 'string' ? flags.key : undefined,
  });
  console.log(`已加密 profile ${PROFILE}：${displayPath(result.dest)}`);
  console.log(`  文件 ${result.fileCount} 个，密文 ${humanBytes(result.bytes)}`);
  console.log(`  密钥：${displayPath(result.keyPath)}（不在仓库内，妥善保管）`);
  if (result.skipped.length) console.log(`  跳过 ${result.skipped.length} 个符号链接/特殊文件`);
}

function cmdUnseal(flags, positional) {
  const input = typeof flags.in === 'string' ? flags.in : positional[0];
  if (!input) die('用法：hippo unseal --in <vault.json> [--to <dir>] [--key <keyfile>] [--force]');
  const dest = typeof flags.to === 'string' ? flags.to : PROFILE_DIR;
  const keyPath = profileKeyPath(CTX, typeof flags.key === 'string' ? flags.key : undefined);
  const result = unsealVault(path.resolve(input), dest, keyPath, { force: Boolean(flags.force) });
  console.log(`已解封 ${result.count} 个文件 → ${displayPath(result.root)}（profile ${result.profile}，创建于 ${result.createdAt}）`);
}

function cmdDoctor() {
  const checks = [];
  const add = (name, ok, detail = '') => checks.push({ name, ok, detail });
  const major = Number(process.versions.node.split('.')[0]);
  add('node>=18', major >= 18, `node ${process.version}`);
  add('hub', fs.existsSync(CTX.HUB), displayPath(CTX.HUB));
  add('profile', fs.existsSync(PROFILE_DIR), `${PROFILE} → ${displayPath(PROFILE_DIR)}`);
  add('memory', fs.existsSync(MEM_DIR), displayPath(MEM_DIR));
  add('index', fs.existsSync(INDEX_FILE), displayPath(INDEX_FILE));
  add('notes', fs.existsSync(NOTES_DIR), displayPath(NOTES_DIR));
  add('golden', fs.existsSync(GOLDEN_FILE), displayPath(GOLDEN_FILE));
  try {
    const mode = fs.statSync(PROFILE_DIR).mode & 0o777;
    add('profile-perms', (mode & 0o077) === 0, mode.toString(8));
  } catch { add('profile-perms', false, '无法读取权限'); }
  const keyPath = profileKeyPath(CTX);
  add('vault-key', fs.existsSync(keyPath), fs.existsSync(keyPath) ? displayPath(keyPath) : '尚未生成（首次 seal 时生成）');
  for (const c of checks) console.log(`${c.ok ? 'OK  ' : 'FAIL'} ${c.name}${c.detail ? ` — ${c.detail}` : ''}`);
  const failed = checks.filter(c => !c.ok).length;
  console.log(`doctor: ${checks.length - failed} ok / ${failed} fail`);
  if (failed) process.exit(1);
}

function help() {
  console.log(`hippo — 赛博海马体 CLI（记忆核心）

用法：
  hippo init [--profile <name>] [--description <text>]   初始化 profile（记忆 + 笔记 + 评测目录）
  hippo index [--check] [--split]          重建记忆索引
  hippo search "<query>" [--k 5] [--json] [--variants "说法1|说法2"]  BM25 检索；变体按最高分合并
  hippo lint                               检查 schema/重复/过期/秘密
  hippo eval [--file <path>] [--min-hit 0.95] [--verbose]
                                           跑 golden set 或盲测集
  hippo stats                              查看记忆与 token 预算
  hippo new <type> <slug>                  新建记忆骨架
  hippo profile list|show|use|create|remove  多用户独立 profile
  hippo seal [--out <file>] [--key <file>]   用本机密钥加密整个 profile（AES-256-GCM）
  hippo unseal --in <vault> [--to <dir>]     解封到指定目录
  hippo doctor                             自检环境/权限
  hippo install --target all --scope user|project [--dry-run] [--link] [--canon <path>]
  hippo help

全局参数：--profile <name>（或环境变量 HIPPO_PROFILE / HIPPO_HOME）
配套命令：hippo-notes（长文本笔记）、hippo-skills（技能分层）`);
}

function main() {
  const raw = process.argv.slice(2);
  const argv = [];
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '--profile') { i++; continue; }
    if (raw[i].startsWith('--profile=')) continue;
    argv.push(raw[i]);
  }
  const [command, ...rest] = argv;
  const { flags, positional } = parseArgs(rest);
  switch (command) {
    case 'index':
      cmdIndex(flags);
      break;
    case 'search':
      cmdSearch(positional, flags);
      break;
    case 'lint':
      cmdLint();
      break;
    case 'eval':
      cmdEval(flags);
      break;
    case 'stats':
      cmdStats();
      break;
    case 'new':
      cmdNew(positional);
      break;
    case 'install':
      cmdInstall(flags);
      break;
    case 'init':
      cmdInit(flags);
      break;
    case 'profile':
      cmdProfile(positional, flags);
      break;
    case 'seal':
      cmdSeal(flags);
      break;
    case 'unseal':
      cmdUnseal(flags, positional);
      break;
    case 'doctor':
      cmdDoctor();
      break;
    case 'help':
    case undefined:
      help();
      break;
    default:
      die(`未知命令：${command}（hippo help 查看用法）`);
  }
}

main();
