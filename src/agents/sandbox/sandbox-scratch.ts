import fs from "node:fs/promises";
import path from "node:path";
import { root as openFsSafeRoot } from "../../infra/fs-safe.js";
import { isPathInside } from "../../infra/path-guards.js";
import { createSubsystemLogger } from "../../logging/subsystem.js";
import { splitSandboxBindSpec } from "./bind-spec.js";
import { isPathInsideContainerRoot } from "./path-utils.js";
import type { SandboxWorkspaceAccess } from "./types.js";
import { normalizeMountContainerPath } from "./workspace-mounts.js";

const sandboxLog = createSubsystemLogger("agent/sandbox");
const sandboxScratchRelativePath = path.posix.join(".openclaw", "tmp");

type SandboxScratchOwner = { uid: number; gid?: number };

function parseSandboxScratchOwner(user: string | undefined): SandboxScratchOwner | undefined {
  const match = /^(\d+)(?::(\d+))?$/u.exec(user?.trim() ?? "");
  if (!match) {
    return undefined;
  }
  const uid = Number(match[1]);
  const gid = match[2] === undefined ? undefined : Number(match[2]);
  if (!Number.isSafeInteger(uid) || (gid !== undefined && !Number.isSafeInteger(gid))) {
    return undefined;
  }
  return gid === undefined ? { uid } : { uid, gid };
}

function scratchTargetIsOverriddenByBind(
  workdir: string,
  binds: readonly string[] | undefined,
): boolean {
  const scratchTarget = normalizeMountContainerPath(
    path.posix.join(workdir, sandboxScratchRelativePath),
  );
  return (binds ?? []).some((spec) => {
    const parsed = splitSandboxBindSpec(spec);
    return (
      parsed !== null &&
      isPathInsideContainerRoot(normalizeMountContainerPath(parsed.container), scratchTarget)
    );
  });
}

/**
 * Default sandbox temp files live below the workspace's `.openclaw` directory.
 * An operator can keep that directory owned by root and unwritable by the
 * sandbox user, which made the exec prelude fail before running the command.
 * Prepare the one scratch directory through the workspace mount, and hand it to
 * the sandbox user when the Gateway has the privileges to do so. Explicit temp
 * paths and custom workdir binds keep their existing behavior, and failures
 * leave the command prelude's `/tmp` fallback in place.
 */
export async function prepareSandboxScratchDirectory(params: {
  workspaceDir: string;
  workdir: string;
  workspaceAccess: SandboxWorkspaceAccess;
  dockerUser: string | undefined;
  binds: readonly string[] | undefined;
  assertCurrent?: () => void;
}): Promise<void> {
  if (process.platform === "win32" || params.workspaceAccess === "ro") {
    return;
  }
  if (scratchTargetIsOverriddenByBind(params.workdir, params.binds)) {
    return;
  }
  const owner = parseSandboxScratchOwner(params.dockerUser);
  if (!owner) {
    return;
  }
  const effectiveUid = process.geteuid?.();
  if (effectiveUid !== undefined && effectiveUid !== 0 && owner.uid !== effectiveUid) {
    return;
  }
  params.assertCurrent?.();
  try {
    const workspaceRoot = await openFsSafeRoot(params.workspaceDir, {
      mutationSymlinks: "reject",
      symlinks: "reject",
      assertBeforeMutation: params.assertCurrent,
    });
    await workspaceRoot.mkdir(".openclaw");
    await workspaceRoot.mkdir(sandboxScratchRelativePath, { private: true });
    const scratchStat = await workspaceRoot.stat(sandboxScratchRelativePath);
    if (!scratchStat.isDirectory || scratchStat.isSymbolicLink) {
      return;
    }
    if (
      scratchStat.uid === owner.uid &&
      (owner.gid === undefined || scratchStat.gid === owner.gid)
    ) {
      return;
    }
    const scratchPath = await workspaceRoot.resolve(sandboxScratchRelativePath);
    if (!isPathInside(workspaceRoot.rootReal, scratchPath)) {
      return;
    }
    // `lchown` never follows a final symlink the sandbox may have swapped in.
    await fs.lchown(scratchPath, owner.uid, owner.gid ?? -1);
  } catch (error) {
    sandboxLog.debug?.(
      `sandbox: could not prepare workspace scratch directory: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  params.assertCurrent?.();
}
