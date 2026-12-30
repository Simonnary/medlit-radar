import fs from 'node:fs';
import path from 'node:path';

/**
 * Small in-memory TTL cache used for feed responses and AI insights.
 */
export class TtlMemoryCache {
  constructor(options = {}) {
    this.ttlMs = Number.isFinite(options.ttlMs) ? options.ttlMs : 10 * 60 * 1000;
    this.maxEntries = Number.isFinite(options.maxEntries) ? options.maxEntries : 200;
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.store = new Map();
  }

  get(key) {
    const hit = this.store.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= this.now()) {
      this.store.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key, value, ttlMs = this.ttlMs) {
    if (this.store.has(key)) this.store.delete(key);
    this.store.set(key, { value, expiresAt: this.now() + ttlMs });
    while (this.store.size > this.maxEntries) {
      const oldest = this.store.keys().next().value;
      this.store.delete(oldest);
    }
  }

  delete(key) {
    this.store.delete(key);
  }

  clear() {
    this.store.clear();
  }

  get size() {
    return this.store.size;
  }
}

/**
 * JSON file-backed cache with TTL entries. Used for EasyScholar journal
 * metrics so repeated searches do not consume API quota.
 *
 * Values are opaque JSON; this cache never stores credentials.
 */
export class JsonFileCache {
  constructor(filePath, options = {}) {
    this.filePath = filePath;
    this.persist = options.persist !== false;
    this.maxEntries = Number.isFinite(options.maxEntries) ? options.maxEntries : 1000;
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.entries = new Map();
    this.loaded = false;
  }

  load() {
    if (this.loaded) return;
    this.loaded = true;
    if (!this.persist || !this.filePath || !fs.existsSync(this.filePath)) return;

    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      const entries = raw && typeof raw === 'object' && raw.entries && typeof raw.entries === 'object'
        ? raw.entries
        : {};
      for (const [key, entry] of Object.entries(entries)) {
        if (entry && Number.isFinite(entry.savedAt) && Object.prototype.hasOwnProperty.call(entry, 'value')) {
          this.entries.set(key, { savedAt: entry.savedAt, value: entry.value });
        }
      }
    } catch {
      // A broken cache must never break the app.
      this.entries.clear();
    }
  }

  get(key, ttlMs) {
    this.load();
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (ttlMs > 0 && this.now() - hit.savedAt >= ttlMs) {
      this.entries.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key, value, savedAt = this.now()) {
    this.load();
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, { savedAt, value });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      this.entries.delete(oldest);
    }
    this.save();
  }

  save() {
    if (!this.persist || !this.filePath) return;
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const payload = { version: 1, updatedAt: this.now(), entries: {} };
      for (const [key, entry] of this.entries.entries()) payload.entries[key] = entry;
      const tmp = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Cache persistence is best effort.
    }
  }
}
