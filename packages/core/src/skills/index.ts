import type { Config } from "../config.js";
import type { Skill } from "../types.js";
import { clarify } from "./clarify.js";
import { kitesurf } from "./kitesurf.js";
import { makeMcpSkill } from "./mcp.js";

/** Semua skill otomatis terpasang. Aktif/nonaktif lewat: /skill <nama> on|off */
export function builtinSkills(cfg: Config, cwd: string): Skill[] {
  return [clarify, makeMcpSkill(cfg.mcp, cwd), kitesurf];
}
