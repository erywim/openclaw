import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createClaudeCliBackends,
  testing as cliBackendsTesting,
} from "../cli-backends.test-support.js";
import {
  createCliRunnerPrepareFixture,
  createTestMcpLoopbackServer,
} from "../cli-runner.test-helpers.js";
import { resolveCliModelDisplay } from "./helpers.js";
import { mockCliMcpPreparation } from "./prepare-mcp.test-support.js";
import { prepareCliRunContext } from "./prepare.js";
import { resetCliRunnerPrepareTestDeps } from "./prepare.test-support.js";

describe("CLI prompt model display", () => {
  let fixture: ReturnType<typeof createCliRunnerPrepareFixture>;

  beforeEach(() => {
    cliBackendsTesting.setDepsForTest({
      resolvePluginSetupCliBackend: () => undefined,
      resolveRuntimeCliBackends: () => createClaudeCliBackends() as never,
    });
    mockCliMcpPreparation({
      getActiveMcpLoopbackRuntime: vi.fn(() => undefined),
      ensureMcpLoopbackServer: vi.fn(createTestMcpLoopbackServer),
      resolveMcpLoopbackPolicyTools: vi.fn(() => ({ agentId: "main", tools: [] })),
      resolveMcpLoopbackScopedTools: vi.fn(() => ({ agentId: "main", tools: [] })),
      prepareClaudeCliSkillsPlugin: vi.fn(async () => ({
        args: [],
        cleanup: vi.fn(async () => undefined),
      })),
    });
    fixture = createCliRunnerPrepareFixture(prepareCliRunContext);
  });

  afterEach(async () => {
    resetCliRunnerPrepareTestDeps();
    cliBackendsTesting.resetDepsForTest();
    await fixture.cleanup();
  });

  it("labels a Claude CLI run with the configured Anthropic model ref", async () => {
    const prepared = await fixture.prepare({
      config: { agents: { defaults: { model: "anthropic/claude-opus-5-5" } } },
      provider: "claude-cli",
      model: "claude-opus-5-5",
      requesterModel: { provider: "anthropic", model: "claude-opus-5-5" },
    });

    expect(prepared.systemPrompt).toContain("model=anthropic/claude-opus-5-5");
    expect(prepared.systemPrompt).not.toContain("model=claude-cli/claude-opus-5-5");
  });
});

describe("resolveCliModelDisplay", () => {
  it("shows the canonical model ref selected by the caller, not the CLI backend id", () => {
    expect(
      resolveCliModelDisplay(
        {
          provider: "claude-cli",
          requesterModel: { provider: "anthropic", model: "claude-opus-5-5" },
        },
        "claude-opus-5-5",
        { modelProvider: "anthropic" },
      ),
    ).toBe("anthropic/claude-opus-5-5");
  });

  it("uses the backend's canonical provider when the caller supplied no requester model", () => {
    expect(
      resolveCliModelDisplay({ provider: "claude-cli" }, "claude-opus-5-5", {
        modelProvider: "anthropic",
      }),
    ).toBe("anthropic/claude-opus-5-5");
  });

  it("keeps the backend id for a CLI backend with no canonical provider", () => {
    expect(resolveCliModelDisplay({ provider: "custom-cli" }, "local-model", {})).toBe(
      "custom-cli/local-model",
    );
  });
});
