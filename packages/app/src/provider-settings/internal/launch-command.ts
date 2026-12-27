import type { MutableDaemonConfig, MutableDaemonConfigPatch } from "@getpaseo/protocol/messages";

type ProviderConfig = MutableDaemonConfig["providers"][string];

/** What the launch form edits: the binary, its arguments as typed, and NAME=value lines. */
export interface LaunchDraft {
  command: string;
  args: string;
  env: string;
}

export type LaunchDraftProblem = "commandRequired" | "envInvalid";

/** The stored override as the form shows it; whatever it does not override is empty. */
export function readLaunchDraft(provider: ProviderConfig | undefined): LaunchDraft {
  const [command = "", ...args] = provider?.command ?? [];
  return {
    command,
    args: args.map(quoteLaunchArg).join(" "),
    env: Object.entries(provider?.env ?? {})
      .map(([name, value]) => `${name}=${value}`)
      .join("\n"),
  };
}

/** Whether the provider runs a launch other than its own. */
export function isLaunchCustomized(provider: ProviderConfig | undefined): boolean {
  return Boolean(provider?.command?.length) || Object.keys(provider?.env ?? {}).length > 0;
}

/**
 * Splits an argument line on whitespace. Single or double quotes keep a run together, a
 * backslash escapes the next character outside single quotes, and `""` is an empty argument.
 */
export function parseLaunchArgs(text: string): string[] {
  const chars = Array.from(text);
  const args: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let started = false;
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index]!;
    if (char === "\\" && quote !== "'" && index + 1 < chars.length) {
      current += chars[index + 1]!;
      index += 1;
      started = true;
    } else if (quote !== null) {
      if (char === quote) quote = null;
      else current += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) args.push(current);
      current = "";
      started = false;
    } else {
      current += char;
      started = true;
    }
  }
  if (started) args.push(current);
  return args;
}

/** Quotes an argument only when it would otherwise split or change meaning. */
export function quoteLaunchArg(arg: string): string {
  return arg === "" || /[\s"'\\]/.test(arg) ? `"${arg.replace(/(["\\])/g, "\\$1")}"` : arg;
}

/**
 * NAME=value lines as a record, or null when a line is not NAME=value or repeats a name.
 * Blank lines are ignored; the value is everything after the first `=`, as written.
 */
export function parseLaunchEnv(text: string): Record<string, string> | null {
  const env: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const equals = line.indexOf("=");
    const name = equals === -1 ? "" : line.slice(0, equals).trim();
    if (!name || Object.hasOwn(env, name)) return null;
    env[name] = line.slice(equals + 1);
  }
  return env;
}

/** Everything a draft gets wrong, so the form can mark each field at once. */
export function validateLaunchDraft(
  draft: LaunchDraft,
  options: { requiresCommand: boolean },
): LaunchDraftProblem[] {
  const problems: LaunchDraftProblem[] = [];
  if (!draft.command.trim() && (options.requiresCommand || parseLaunchArgs(draft.args).length > 0)) {
    problems.push("commandRequired");
  }
  if (parseLaunchEnv(draft.env) === null) problems.push("envInvalid");
  return problems;
}

/**
 * The patch that stores the draft. A field the draft leaves empty is cleared (null), so the
 * provider's own applies again; `validateLaunchDraft` sees to the command a provider needs.
 */
export function buildLaunchPatch(provider: string, draft: LaunchDraft): MutableDaemonConfigPatch {
  const command = draft.command.trim();
  const env = parseLaunchEnv(draft.env) ?? {};
  return {
    providers: {
      [provider]: {
        command: command ? [command, ...parseLaunchArgs(draft.args)] : null,
        env: Object.keys(env).length > 0 ? env : null,
      },
    },
  };
}

/** The command line as it would be typed, for a summary. */
export function formatLaunchCommand(argv: readonly string[]): string {
  return argv.map(quoteLaunchArg).join(" ");
}
