// Shared core: profile paths, zero-dependency encrypted vault (AES-256-GCM + scrypt).
// No personal data lives here; every profile is a self-contained directory.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(file, value, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode });
  fs.renameSync(tmp, file);
}

export function extractProfileFlag(argv = process.argv.slice(2)) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--profile' && argv[i + 1]) return argv[i + 1];
    if (argv[i].startsWith('--profile=')) return argv[i].slice('--profile='.length);
  }
  return null;
}

export function resolveContext(opts = {}) {
  const root = opts.root || process.env.HIPPO_REPO || REPO_ROOT;
  const hub = path.resolve(opts.hub || process.env.HIPPO_HOME || root);
  const hubConfigFile = path.join(hub, 'hub.json');
  const hubConfig = readJson(hubConfigFile, {}) || {};
  const profile = opts.profile || extractProfileFlag() || process.env.HIPPO_PROFILE || hubConfig.activeProfile || 'default';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(profile)) {
    throw new Error(`非法 profile 名称：${profile}（仅允许字母数字 . _ -，最长 64）`);
  }
  const profileDir = profile === 'default' ? hub : path.join(hub, 'profiles', profile);
  return {
    ROOT: root,
    HUB: hub,
    HUB_CONFIG_FILE: hubConfigFile,
    PROFILE: profile,
    PROFILE_DIR: profileDir,
    MEM_DIR: path.join(profileDir, 'memory'),
    INDEX_FILE: path.join(profileDir, 'memory', 'MEMORY.md'),
    GOLDEN_FILE: path.join(profileDir, 'eval', 'golden.jsonl'),
    NOTES_DIR: path.join(profileDir, 'notes'),
    KEYS_DIR: path.join(hub, 'keys'),
    VAULTS_DIR: path.join(hub, 'vaults'),
    TRASH_DIR: path.join(hub, 'trash'),
  };
}

export function listProfiles(hub) {
  const names = new Set(['default']);
  const dir = path.join(hub, 'profiles');
  if (fs.existsSync(dir)) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith('.')) names.add(entry.name);
    }
  }
  return [...names];
}

const PROFILE_KEY_DIRS = ['user', 'feedback', 'project', 'reference'];

export function ensureProfile(ctx, { description = '' } = {}) {
  const { PROFILE_DIR, MEM_DIR, PROFILE, HUB, HUB_CONFIG_FILE } = ctx;
  fs.mkdirSync(PROFILE_DIR, { recursive: true, mode: 0o700 });
  if (PROFILE_DIR !== ctx.ROOT) fs.chmodSync(PROFILE_DIR, 0o700);
  for (const dir of PROFILE_KEY_DIRS) fs.mkdirSync(path.join(MEM_DIR, dir), { recursive: true, mode: 0o700 });
  const template = path.join(ctx.ROOT, 'templates', 'memory', '_template.md');
  if (fs.existsSync(template)) {
    fs.copyFileSync(template, path.join(MEM_DIR, '_template.md'));
    fs.chmodSync(path.join(MEM_DIR, '_template.md'), 0o600);
  }
  if (!fs.existsSync(ctx.INDEX_FILE)) {
    fs.writeFileSync(ctx.INDEX_FILE, '# 记忆索引\n\n> 运行 `hippo index` 生成。\n', { mode: 0o600 });
  }
  fs.mkdirSync(path.dirname(ctx.GOLDEN_FILE), { recursive: true, mode: 0o700 });
  if (!fs.existsSync(ctx.GOLDEN_FILE)) fs.writeFileSync(ctx.GOLDEN_FILE, '', { mode: 0o600 });
  fs.mkdirSync(path.join(ctx.NOTES_DIR, 'journal'), { recursive: true, mode: 0o700 });
  const notesTemplate = path.join(ctx.ROOT, 'templates', 'notes');
  for (const file of ['MEMORY.md', 'USER.md']) {
    const dest = path.join(ctx.NOTES_DIR, file);
    if (!fs.existsSync(dest)) {
      const src = path.join(notesTemplate, file);
      fs.writeFileSync(dest, fs.existsSync(src) ? fs.readFileSync(src, 'utf8') : `# ${file}\n`, { mode: 0o600 });
    }
  }
  const cfgFile = path.join(PROFILE_DIR, 'profile.json');
  if (!fs.existsSync(cfgFile)) {
    writeJsonAtomic(cfgFile, {
      name: PROFILE,
      description,
      createdAt: new Date().toISOString(),
      schema: 'hippo-profile-v1',
    });
  }
  const hubConfig = readJson(HUB_CONFIG_FILE, {}) || {};
  if (!hubConfig.activeProfile) {
    hubConfig.activeProfile = 'default';
    hubConfig.schema = 'hippo-hub-v1';
    writeJsonAtomic(HUB_CONFIG_FILE, hubConfig);
  }
  fs.mkdirSync(path.join(HUB, 'profiles'), { recursive: true, mode: 0o700 });
  return ctx;
}

export function humanBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

export function profileKeyPath(ctx, keyFile) {
  return keyFile
    ? path.resolve(keyFile)
    : process.env.HIPPO_KEY_FILE
      ? path.resolve(process.env.HIPPO_KEY_FILE)
      : path.join(ctx.KEYS_DIR, `${ctx.PROFILE}.key`);
}

export function loadOrCreateKey(keyPath, create = false) {
  if (fs.existsSync(keyPath)) {
    const text = fs.readFileSync(keyPath, 'utf8').trim();
    if (!/^[0-9a-fA-F]{64}$/.test(text)) throw new Error(`密钥文件格式不合法（应为 64 位 hex）：${keyPath}`);
    return Buffer.from(text, 'hex');
  }
  if (!create) throw new Error(`找不到密钥文件：${keyPath}`);
  fs.mkdirSync(path.dirname(keyPath), { recursive: true, mode: 0o700 });
  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, `${key.toString('hex')}\n`, { mode: 0o600 });
  return key;
}

function collectFiles(root, { skipDirs = new Set(['.git', 'keys', 'vaults', 'trash', 'staging', 'node_modules']) } = {}) {
  const out = {};
  const skipped = [];
  const walk = (dir, relBase) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) {
        skipped.push({ rel, reason: 'symlink' });
        continue;
      }
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        walk(full, rel);
      } else if (entry.isFile()) {
        out[rel] = fs.readFileSync(full, 'utf8');
      }
    }
  };
  walk(root, '');
  return { files: out, skipped };
}

export function sealProfile(ctx, { out, key } = {}) {
  const keyPath = profileKeyPath(ctx, key);
  const keyBuf = loadOrCreateKey(keyPath, true);
  const { files, skipped } = collectFiles(ctx.PROFILE_DIR);
  const payload = zlib.gzipSync(
    Buffer.from(
      JSON.stringify({
        format: 'hippo-vault-v1',
        profile: ctx.PROFILE,
        createdAt: new Date().toISOString(),
        files,
      }),
      'utf8',
    ),
    { level: 9 },
  );
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const N = 1 << 15;
  const r = 8;
  const p = 1;
  const dk = crypto.scryptSync(keyBuf, salt, 32, { N, r, p, maxmem: 128 * 1024 * 1024 });
  const cipher = crypto.createCipheriv('aes-256-gcm', dk, iv);
  cipher.setAAD(Buffer.from('hippo-vault-v1'));
  const data = Buffer.concat([cipher.update(payload), cipher.final()]);
  const tag = cipher.getAuthTag();
  const envelope = {
    format: 'hippo-vault-v1',
    profile: ctx.PROFILE,
    createdAt: new Date().toISOString(),
    kdf: { name: 'scrypt', salt: salt.toString('base64'), N, r, p },
    cipher: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: data.toString('base64'),
    fileCount: Object.keys(files).length,
    skipped,
  };
  const dest = path.resolve(out || path.join(ctx.VAULTS_DIR, `${ctx.PROFILE}.hippo.vault.json`));
  fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
  fs.writeFileSync(dest, JSON.stringify(envelope, null, 2), { mode: 0o600 });
  return { dest, keyPath, fileCount: envelope.fileCount, skipped, bytes: fs.statSync(dest).size };
}

export function unsealVault(input, destDir, keyPath, { force = false } = {}) {
  const envelope = JSON.parse(fs.readFileSync(input, 'utf8'));
  if (envelope.format !== 'hippo-vault-v1') throw new Error(`不支持的 vault 格式：${envelope.format}`);
  if (!fs.existsSync(keyPath)) throw new Error(`找不到密钥文件：${keyPath}`);
  const keyHex = fs.readFileSync(keyPath, 'utf8').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(keyHex)) throw new Error('密钥文件格式不合法');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const kdf = envelope.kdf || {};
  const salt = Buffer.from(kdf.salt, 'base64');
  const dk = crypto.scryptSync(keyBuf, salt, 32, {
    N: kdf.N || 1 << 15,
    r: kdf.r || 8,
    p: kdf.p || 1,
    maxmem: 128 * 1024 * 1024,
  });
  const decipher = crypto.createDecipheriv('aes-256-gcm', dk, Buffer.from(envelope.iv, 'base64'));
  decipher.setAAD(Buffer.from('hippo-vault-v1'));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  const payload = zlib.gunzipSync(Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]));
  const parsed = JSON.parse(payload.toString('utf8'));
  if (parsed.format !== 'hippo-vault-v1') throw new Error('vault 明文格式不合法');
  const files = parsed.files || {};
  const root = path.resolve(destDir);
  for (const rel of Object.keys(files)) {
    const clean = path.normalize(rel);
    if (clean.startsWith('..') || path.isAbsolute(clean)) throw new Error(`vault 内含非法路径：${rel}`);
    const target = path.join(root, clean);
    if (!target.startsWith(root + path.sep) && target !== root) throw new Error(`vault 路径越界：${rel}`);
    if (fs.existsSync(target) && !force) throw new Error(`目标已存在：${target}（加 --force 覆盖）`);
  }
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  let count = 0;
  for (const [rel, content] of Object.entries(files)) {
    const clean = path.normalize(rel);
    const target = path.join(root, clean);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.writeFileSync(target, content, { mode: 0o600 });
    count++;
  }
  return { count, profile: parsed.profile, createdAt: parsed.createdAt, root };
}

export function estimateTokens(text) {
  if (!text) return 0;
  const cjk = (text.match(/[\u3400-\u9fff]/g) || []).length;
  return Math.round(cjk * 0.9 + (text.length - cjk) / 3.5);
}

export function toPosix(p) {
  return p.split(path.sep).join('/');
}

export { os, fs, path, process };
