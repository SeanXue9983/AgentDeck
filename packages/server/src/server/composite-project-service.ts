import { mkdir, rm, stat, symlink } from "node:fs/promises";
import { basename, isAbsolute, relative as pathRelative, resolve, sep } from "node:path";
import { resolvePaseoHome } from "./paseo-home.js";
import { expandTilde } from "../utils/path.js";
import type { PersistedProjectRecord } from "./workspace-registry.js";

export type CompositeProjectErrorCode = "invalid_paths" | "directory_not_found" | "composite_failed";

export class CompositeProjectError extends Error {
  constructor(
    readonly code: CompositeProjectErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "CompositeProjectError";
  }
}

// Composite containers live under $PASEO_HOME/composite so they never collide with the
// user's own folders and are easy to find and clean up by hand.
export const COMPOSITE_PROJECTS_DIR = "composite";
export const MAX_COMPOSITE_PATHS = 10;

/** AgentDeck: true when the path is a composite container created under `$PASEO_HOME/composite`. */
export function isCompositeWorkspacePath(candidate: string): boolean {
  const compositeRoot = resolve(resolvePaseoHome(process.env), COMPOSITE_PROJECTS_DIR);
  const pathRelativeResolved = pathRelative(compositeRoot, resolve(candidate));
  return pathRelativeResolved !== "" && !pathRelativeResolved.startsWith(`..${sep}`) && !isAbsolute(pathRelativeResolved);
}

export interface CreateCompositeProjectInput {
  paths: string[];
  name?: string;
  /** The folder the project is anchored to: drives the container name and link order. */
  primaryPath?: string;
  paseoHome: string;
}

export interface CompositeProjectLink {
  linkPath: string;
  target: string;
}

export interface CreateCompositeProjectResult {
  compositeRoot: string;
  links: CompositeProjectLink[];
  project: PersistedProjectRecord;
}

interface CompositeProjectFileSystem {
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
  symlink(target: string, linkPath: string): Promise<void>;
  rm(path: string, options: { force: boolean }): Promise<void>;
}

const nodeCompositeProjectFileSystem: CompositeProjectFileSystem = {
  // Wrapped so the recursive mkdir's `string | undefined` result does not leak into the seam.
  async mkdir(path, options) {
    await mkdir(path, options);
  },
  symlink,
  rm,
};

interface CreateCompositeProjectDependencies {
  filesystem?: CompositeProjectFileSystem;
  isDirectory?(path: string): Promise<boolean>;
  registerProject(compositeRoot: string): Promise<PersistedProjectRecord>;
}

export async function createCompositeProject(
  input: CreateCompositeProjectInput,
  dependencies: CreateCompositeProjectDependencies,
): Promise<CreateCompositeProjectResult> {
  const filesystem = dependencies.filesystem ?? nodeCompositeProjectFileSystem;
  const isDirectory =
    dependencies.isDirectory ??
    (async (path: string) => {
      try {
        return (await stat(path)).isDirectory();
      } catch {
        return false;
      }
    });

  const sources = [...new Set(input.paths.map((path) => resolve(expandTilde(path.trim()))))];
  if (sources.length < 2) {
    throw new CompositeProjectError("invalid_paths", "Pick at least two distinct directories");
  }
  if (sources.length > MAX_COMPOSITE_PATHS) {
    throw new CompositeProjectError(
      "invalid_paths",
      `A composite project supports at most ${MAX_COMPOSITE_PATHS} directories`,
    );
  }
  for (const source of sources) {
    if (!isAbsolute(source)) {
      throw new CompositeProjectError("invalid_paths", `Path must be absolute: ${source}`);
    }
    if (!(await isDirectory(source))) {
      throw new CompositeProjectError("directory_not_found", `Directory not found: ${source}`);
    }
  }
  // The primary folder anchors the project: it names the container and leads the links.
  // An unknown or missing primary falls back to the given order and derived naming.
  const primary = input.primaryPath === undefined ? null : resolve(expandTilde(input.primaryPath.trim()));
  const orderedSources = primary && sources.includes(primary)
    ? [primary, ...sources.filter((source) => source !== primary)]
    : sources;
  const baseName =
    sanitizeCompositeName(input.name) ??
    (primary ? sanitizeCompositeName(basename(primary)) : null) ??
    deriveCompositeName(orderedSources);
  const compositeRoot = await allocateCompositeFolder(filesystem, resolve(input.paseoHome, COMPOSITE_PROJECTS_DIR), baseName);

  const createdLinks: string[] = [];
  try {
    const usedLinkNames = new Set<string>();
    const links: CompositeProjectLink[] = [];
    for (const source of orderedSources) {
      const linkName = uniqueLinkName(usedLinkNames, basename(source));
      const linkPath = resolve(compositeRoot, linkName);
      await filesystem.symlink(source, linkPath);
      createdLinks.push(linkPath);
      links.push({ linkPath, target: source });
    }
    let project: PersistedProjectRecord;
    try {
      project = await dependencies.registerProject(compositeRoot);
    } catch (registrationError) {
      throw new CompositeProjectError(
        "composite_failed",
        `Failed to register composite project: ${errorMessage(registrationError)}`,
      );
    }
    return { compositeRoot, links, project };
  } catch (error) {
    // Roll back everything this attempt created so no half-built container is left behind.
    for (const link of createdLinks.reverse()) {
      await filesystem.rm(link, { force: true }).catch(() => undefined);
    }
    await filesystem.rm(compositeRoot, { force: true }).catch(() => undefined);
    throw error;
  }
}

function sanitizeCompositeName(name: string | undefined): string | null {
  const cleaned = (name ?? "")
    .trim()
    .replace(/[^\w.-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 64) : null;
}

function deriveCompositeName(sources: string[]): string {
  const joined = sources.map((source) => basename(source) || "folder").join("+");
  return sanitizeCompositeName(joined) ?? "composite";
}

function uniqueLinkName(used: Set<string>, base: string): string {
  const safeBase = base || "folder";
  let candidate = safeBase;
  for (let suffix = 2; used.has(candidate); suffix += 1) {
    candidate = `${safeBase}-${suffix}`;
  }
  used.add(candidate);
  return candidate;
}

async function allocateCompositeFolder(
  filesystem: CompositeProjectFileSystem,
  compositeHome: string,
  baseName: string,
): Promise<string> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidateName = attempt === 0 ? baseName : `${baseName}-${attempt + 1}`;
    const candidatePath = resolve(compositeHome, candidateName);
    try {
      await filesystem.mkdir(compositeHome, { recursive: true });
      await filesystem.mkdir(candidatePath);
      return candidatePath;
    } catch (error) {
      const code = nodeErrorCode(error);
      if (code === "EEXIST") {
        continue;
      }
      if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
        throw new CompositeProjectError(
          "composite_failed",
          `Permission denied creating composite folder: ${candidatePath}`,
        );
      }
      throw new CompositeProjectError(
        "composite_failed",
        `Failed to create composite folder: ${errorMessage(error)}`,
      );
    }
  }
  throw new CompositeProjectError(
    "composite_failed",
    "Could not allocate a unique composite folder name",
  );
}

function nodeErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error)) {
    return null;
  }
  return typeof error.code === "string" ? error.code : null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
