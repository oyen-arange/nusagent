export type Json = Record<string, unknown>;

export interface ToolCall { id: string; name: string; args: Json }

export type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; content: string };

export interface ToolContext {
  cwd: string;
  host: Host;
  memory: import("./memory.js").Memory;
}

export interface Tool {
  name: string;
  description: string;
  parameters: Json; // JSON Schema
  /** needs user approval before running (write, bash, ...) */
  dangerous?: boolean;
  run(args: any, ctx: ToolContext): Promise<string>;
}

/**
 * A Skill = otak (brain) + memori (memory scope) + tangan (hands/tools).
 * Toggle with:  /skill <name> on|off
 */
export interface Skill {
  name: string;
  description: string;
  defaultOn: boolean;
  /** otak: instructions injected into the system prompt while the skill is ON */
  brain: string;
  /** tangan: tools the skill gives the agent while ON */
  hands(ctx: ToolContext): Promise<Tool[]> | Tool[];
  /** memori: namespace in memory store; notes are injected while ON */
  memoryScope?: string;
  onDisable?(): Promise<void> | void;
}

export type AgentEvent =
  | { type: "text"; text: string }
  | { type: "tool_start"; id: string; name: string; args: Json }
  | { type: "tool_end"; id: string; name: string; output: string; error?: boolean }
  | { type: "ask"; id: string; question: string; options: string[] }
  | { type: "confirm"; id: string; message: string }
  | { type: "info"; text: string }
  | { type: "error"; text: string }
  | { type: "skills"; skills: { name: string; description: string; on: boolean }[] }
  | { type: "done" };

export interface Host {
  emit(ev: AgentEvent): void;
  ask(question: string, options: string[]): Promise<string>;
  confirm(message: string): Promise<boolean>;
}
