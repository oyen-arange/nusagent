import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { HOME } from "./config.js";

export interface Note { id: number; scope: string; text: string; at: string }

/** Persistent memory (JSON file). Scopes: "global" or a skill name. */
export class Memory {
  private notes: Note[] = [];
  private file: string;

  constructor(file = join(HOME, "memory.json")) {
    this.file = file;
    try { if (existsSync(file)) this.notes = JSON.parse(readFileSync(file, "utf8")); } catch { this.notes = []; }
  }

  private save() {
    mkdirSync(join(this.file, ".."), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.notes, null, 2));
  }

  add(text: string, scope = "global"): Note {
    const id = (this.notes.at(-1)?.id ?? 0) + 1;
    const n = { id, scope, text, at: new Date().toISOString() };
    this.notes.push(n); this.save(); return n;
  }

  remove(id: number): boolean {
    const before = this.notes.length;
    this.notes = this.notes.filter((n) => n.id !== id);
    this.save(); return this.notes.length < before;
  }

  list(scopes?: string[]): Note[] {
    return scopes ? this.notes.filter((n) => scopes.includes(n.scope)) : [...this.notes];
  }

  search(q: string): Note[] {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean);
    return this.notes.filter((n) => w.some((x) => n.text.toLowerCase().includes(x)));
  }

  clear() { this.notes = []; this.save(); }
}
