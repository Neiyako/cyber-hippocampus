#!/usr/bin/env node
// hippo-notes — 长文本记忆层：USER.md / MEMORY.md / 每日 journal，与海马体（触发词记忆）分离。
// 读写当前 profile 的 notes/ 目录；不参与 BM25 索引，不读取其他 profile。
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { resolveContext, ensureProfile, humanBytes } from './lib/core.mjs';

function die(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

function localDate(d = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function localTime(d = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function parse(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) { flags[key] = next; i++; } else flags[key] = true;
    } else positional.push(argv[i]);
  }
  return { flags, positional };
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith('.md')) out.push(full);
  }
  return out.sort();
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
  const { flags, positional } = parse(rest);
  const ctx = resolveContext();
  if (!fs.existsSync(ctx.PROFILE_DIR)) ensureProfile(ctx);
  const notes = ctx.NOTES_DIR;

  if (command === 'init') {
    ensureProfile(ctx);
    console.log(`notes 已就绪：${notes}`);
    return;
  }
  if (command === 'path') {
    console.log(notes);
    if (flags.json) console.log(JSON.stringify({ profile: ctx.PROFILE, notes, journal: path.join(notes, 'journal') }));
    return;
  }
  if (command === 'append') {
    const text = positional.join(' ').trim();
    if (!text) die('用法：hippo-notes append "文本"');
    const dir = path.join(notes, 'journal');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, `${localDate()}.md`);
    if (!fs.existsSync(file)) fs.writeFileSync(file, `# ${localDate()}\n\n`, { mode: 0o600 });
    fs.appendFileSync(file, `- ${localTime()} ${text}\n`);
    console.log(`已追加到 ${file}`);
    return;
  }
  if (command === 'today') {
    const file = path.join(notes, 'journal', `${localDate()}.md`);
    if (!fs.existsSync(file)) { console.log('（今天还没有记录）'); return; }
    process.stdout.write(fs.readFileSync(file, 'utf8'));
    return;
  }
  if (command === 'show') {
    const name = positional[0];
    if (!name) die('用法：hippo-notes show <memory|user|YYYY-MM-DD>');
    const map = { memory: 'MEMORY.md', user: 'USER.md' };
    const file = map[name] ? path.join(notes, map[name]) : path.join(notes, 'journal', `${name}.md`);
    if (!fs.existsSync(file)) die(`文件不存在：${file}`);
    process.stdout.write(fs.readFileSync(file, 'utf8'));
    return;
  }
  if (command === 'search') {
    const query = positional.join(' ').trim().toLowerCase();
    if (!query) die('用法：hippo-notes search "关键词"');
    let hits = 0;
    for (const file of walk(notes)) {
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, idx) => {
        if (line.toLowerCase().includes(query)) {
          hits++;
          console.log(`${path.relative(notes, file)}:${idx + 1}: ${line.trim().slice(0, 200)}`);
        }
      });
    }
    if (!hits) console.log('无命中');
    return;
  }
  if (command === 'stats') {
    const files = walk(notes);
    let bytes = 0;
    let lines = 0;
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      bytes += Buffer.byteLength(text);
      lines += text.split('\n').length;
    }
    console.log(`profile：${ctx.PROFILE}`);
    console.log(`文件：${files.length}，${lines} 行，${humanBytes(bytes)}`);
    return;
  }
  console.log(`hippo-notes — 长文本记忆层

用法：
  hippo-notes init                    初始化 notes/（若不存在）
  hippo-notes path                    打印当前 profile 的 notes 路径
  hippo-notes append "文本"           追加到今日 journal
  hippo-notes today                   查看今日 journal
  hippo-notes show <memory|user|YYYY-MM-DD>
  hippo-notes search "关键词"         在 notes/ 下做字面检索
  hippo-notes stats                   统计

全局参数：--profile <name>（或 HIPPO_PROFILE / HIPPO_HOME）`);
}

main();
