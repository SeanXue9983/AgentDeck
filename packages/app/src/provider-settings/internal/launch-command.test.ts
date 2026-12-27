import { describe, expect, it } from "vitest";
import {
  buildLaunchPatch,
  formatLaunchCommand,
  isLaunchCustomized,
  parseLaunchArgs,
  parseLaunchEnv,
  quoteLaunchArg,
  readLaunchDraft,
  validateLaunchDraft,
  type LaunchDraft,
} from "./launch-command";

function draft(overrides: Partial<LaunchDraft> = {}): LaunchDraft {
  return { command: "claude", args: "", env: "", ...overrides };
}

describe("parseLaunchArgs", () => {
  it("splits on whitespace and ignores surrounding space", () => {
    expect(parseLaunchArgs("  --dangerously-skip-permissions   --verbose ")).toEqual([
      "--dangerously-skip-permissions",
      "--verbose",
    ]);
  });

  it("keeps a quoted run together and lets a backslash escape", () => {
    expect(parseLaunchArgs(`--name "a b" 'c d' e\\"f \\\\g`)).toEqual([
      "--name",
      "a b",
      "c d",
      'e"f',
      "\\g",
    ]);
  });

  it("keeps an empty quoted argument", () => {
    expect(parseLaunchArgs(`--opt "" x`)).toEqual(["--opt", "", "x"]);
  });

  it("reads nothing from an empty line", () => {
    expect(parseLaunchArgs("")).toEqual([]);
  });
});

describe("quoteLaunchArg", () => {
  it("quotes only what would otherwise split or change meaning", () => {
    expect(quoteLaunchArg("--verbose")).toBe("--verbose");
    expect(quoteLaunchArg("")).toBe('""');
    expect(quoteLaunchArg('a "b"\\c')).toBe('"a \\"b\\"\\\\c"');
  });

  it("round-trips through parseLaunchArgs", () => {
    const args = ["plain", "two words", 'q"uote', "back\\slash", ""];
    expect(parseLaunchArgs(formatLaunchCommand(args))).toEqual(args);
  });
});

describe("parseLaunchEnv", () => {
  it("reads NAME=value lines, skipping blank ones and keeping the value as written", () => {
    expect(parseLaunchEnv("A=1\n\n  B=x=y  ")).toEqual({ A: "1", B: "x=y  " });
  });

  it("reads an empty record from an empty input", () => {
    expect(parseLaunchEnv("\n \n")).toEqual({});
  });

  it("rejects a line without a name or with a repeated name", () => {
    expect(parseLaunchEnv("JUST_A_NAME")).toBeNull();
    expect(parseLaunchEnv("=1")).toBeNull();
    expect(parseLaunchEnv("A=1\nA=2")).toBeNull();
  });
});

describe("readLaunchDraft", () => {
  it("shows an unset override as an empty draft", () => {
    expect(readLaunchDraft({ enabled: false })).toEqual({ command: "", args: "", env: "" });
  });

  it("shows the stored command, its arguments and its environment", () => {
    expect(
      readLaunchDraft({
        command: ["claude", "--dangerously-skip-permissions", "two words"],
        env: { A: "1", B: "x=y" },
      }),
    ).toEqual({
      command: "claude",
      args: '--dangerously-skip-permissions "two words"',
      env: "A=1\nB=x=y",
    });
  });
});

describe("isLaunchCustomized", () => {
  it("is true only for a command or an environment", () => {
    expect(isLaunchCustomized(undefined)).toBe(false);
    expect(isLaunchCustomized({ command: undefined, env: undefined })).toBe(false);
    expect(isLaunchCustomized({ env: {} })).toBe(false);
    expect(isLaunchCustomized({ command: ["claude"] })).toBe(true);
    expect(isLaunchCustomized({ env: { A: "1" } })).toBe(true);
  });
});

describe("validateLaunchDraft", () => {
  it("accepts what the form can store", () => {
    expect(validateLaunchDraft(draft(), { requiresCommand: false })).toEqual([]);
    expect(validateLaunchDraft(draft({ args: "--verbose", env: "A=1\nB=2" }), { requiresCommand: false })).toEqual([]);
    expect(validateLaunchDraft(draft({ command: "", env: "A=1" }), { requiresCommand: false })).toEqual([]);
  });

  it("wants a command for arguments, and always when the provider is its command", () => {
    expect(validateLaunchDraft(draft({ command: "  ", args: "--verbose" }), { requiresCommand: false })).toEqual([
      "commandRequired",
    ]);
    expect(validateLaunchDraft(draft({ command: "" }), { requiresCommand: true })).toEqual(["commandRequired"]);
  });

  it("wants well-formed environment lines, and reports every problem at once", () => {
    expect(validateLaunchDraft(draft({ env: "A" }), { requiresCommand: false })).toEqual(["envInvalid"]);
    expect(validateLaunchDraft(draft({ command: "", args: "--x", env: "A" }), { requiresCommand: false })).toEqual([
      "commandRequired",
      "envInvalid",
    ]);
  });
});

describe("buildLaunchPatch", () => {
  it("stores the command with its arguments and environment", () => {
    expect(buildLaunchPatch("claude", draft({ command: " claude ", args: '--x "a b"', env: "A=1\n" }))).toEqual({
      providers: { claude: { command: ["claude", "--x", "a b"], env: { A: "1" } } },
    });
  });

  it("clears what the draft leaves empty", () => {
    expect(buildLaunchPatch("claude", draft({ command: "", env: "A=1" }))).toEqual({
      providers: { claude: { command: null, env: { A: "1" } } },
    });
    expect(buildLaunchPatch("claude", draft({ command: "", args: "", env: "" }))).toEqual({
      providers: { claude: { command: null, env: null } },
    });
  });
});
