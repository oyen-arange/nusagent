import { homedir } from "node:os";
import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

export const HOME = process.env.NUSAGENT_HOME ?? join(homedir(), ".nusagent");

export interface McpServerConfig { command: string; args?: string[]; env?: Record<string, string> }

export interface Config {
  provider: "openai" | "anthropic";
  baseUrl: string;
  apiKey: string;
  model: string;
  autoApprove: boolean;
  maxSteps: number;
  skills: Record<string, boolean>;
  mcp: Record<string, McpServerConfig>;
}

const DEFAULTS: Config = {
  provider: "openai",
  baseUrl: "https://api.openai.com/v1",
  apiKey: "",
  model: "gpt-4o-mini",
  autoApprove: false,
  maxSteps: 25,
  skills: {},
  mcp: {},
};

function readJson(p: string): Partial<Config> {
  try { return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {}; } catch { return {}; }
}

export function loadConfig(cwd: string): Config {
  const file = readJson(join(HOME, "config.json"));
  const local = readJson(join(cwd, "nusagent.json"));
  const e = process.env;
  const cfg: Config = {
    ...DEFAULTS, ...file, ...local,
    skills: { ...file.skills, ...local.skills },
    mcp: { ...file.mcp, ...local.mcp },
  };
  const provider = (e.NUSAGENT_PROVIDER as Config["provider"]) ?? cfg.provider;
  cfg.provider = provider;
  if (provider === "anthropic" && !file.baseUrl && !local.baseUrl && !e.NUSAGENT_BASE_URL) cfg.baseUrl = "https://api.anthropic.com";
  if (e.NUSAGENT_BASE_URL) cfg.baseUrl = e.NUSAGENT_BASE_URL;
  if (e.NUSAGENT_MODEL) cfg.model = e.NUSAGENT_MODEL;
  cfg.apiKey = e.NUSAGENT_API_KEY ?? e.OPENAI_API_KEY ?? e.ANTHROPIC_API_KEY ?? cfg.apiKey;
  if (e.NUSAGENT_AUTO_APPROVE === "1") cfg.autoApprove = true;
  return cfg;
}

/** Persist a skill on/off switch in ~/.nusagent/config.json */
export function saveSkillState(name: string, on: boolean): void {
  mkdirSync(HOME, { recursive: true });
  const p = join(HOME, "config.json");
  const cur = readJson(p);
  cur.skills = { ...cur.skills, [name]: on };
  writeFileSync(p, JSON.stringify(cur, null, 2));
}
