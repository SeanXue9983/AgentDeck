import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

const MARK_ASSET = path.resolve(import.meta.dirname, "../../../assets/images/agentdeck-mark.png");
const LOCKUP_ASSET = path.resolve(
  import.meta.dirname,
  "../../../assets/images/agentdeck-lockup-horizontal.png",
);

async function renderWebProbe(contents: string) {
  const { outputFiles } = await build({
    stdin: {
      contents,
      resolveDir: path.resolve(import.meta.dirname, "../../.."),
      loader: "jsx",
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    mainFields: ["browser", "module", "main"],
    conditions: ["browser"],
    resolveExtensions: [".web.tsx", ".web.ts", ".web.js", ".tsx", ".ts", ".js", ".json"],
    loader: { ".png": "dataurl", ".svg": "text" },
    alias: { "react-native": "react-native-web", "@": path.resolve(import.meta.dirname, "../..") },
    jsx: "automatic",
    define: { __DEV__: "true", "process.env.NODE_ENV": '"development"' },
  });
  return spawnSync(process.execPath, ["-"], {
    input: outputFiles[0].text,
    encoding: "utf8",
  });
}

describe("PaseoLogo", () => {
  it("points at the generated AgentDeck logo assets", () => {
    expect(existsSync(MARK_ASSET)).toBe(true);
    expect(existsSync(LOCKUP_ASSET)).toBe(true);
  });

  it("renders the AgentDeck mark at the requested size", async () => {
    const result = await renderWebProbe(`
      import React from "react";
      import { renderToStaticMarkup } from "react-dom/server";
      import { PaseoLogo } from "./src/components/icons/paseo-logo";

      const rendered = renderToStaticMarkup(<PaseoLogo size={24} />);
      console.log(JSON.stringify({ rendered }));
    `);

    expect(result.status, result.stderr).toBe(0);
    const { rendered } = JSON.parse(result.stdout) as { rendered: string };
    // react-native-web renders an Image as a div with the (inlined) asset as a data URL.
    expect(rendered).toContain("data:image/png");
    expect(rendered).toContain("width:24px");
    expect(rendered).toContain("height:24px");
  });

  it("renders the horizontal lockup at the canonical 580x144 aspect", async () => {
    const result = await renderWebProbe(`
      import React from "react";
      import { renderToStaticMarkup } from "react-dom/server";
      import { PaseoLockup } from "./src/components/icons/paseo-logo";

      const rendered = renderToStaticMarkup(<PaseoLockup height={22} />);
      console.log(JSON.stringify({ rendered }));
    `);

    expect(result.status, result.stderr).toBe(0);
    const { rendered } = JSON.parse(result.stdout) as { rendered: string };
    expect(rendered).toContain("data:image/png");
    // 580 / 144 * 22 = 88.61…; react-native-web emits the computed width in full precision.
    expect(rendered).toContain("width:88.611");
    expect(rendered).toContain("height:22px");
  });
});
