import { describe, expect, test } from "bun:test";

import type {
  ModelConfig,
  ModelProviderGroup,
  Thread,
} from "@llm-space/core";

import {
  buildSharedThread,
  buildSharedThreadFromRuntime,
  type ShareSourceRuntime,
} from "./share-thread";

function _model(
  provider: string,
  id: string,
  name: string
): ModelProviderGroup["models"][number] {
  return {
    provider,
    id,
    name,
    api: "openai-completions" as const,
    baseUrl: "https://example.com",
    reasoning: false,
    input: ["text"],
    contextWindow: 128_000,
    maxTokens: 16_384,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
}

const PROVIDERS = [
  {
    id: "provider",
    name: "Provider",
    models: [_model("provider", "default-model", "Default Model")],
  },
] satisfies ModelProviderGroup[];

describe("buildSharedThread", () => {
  test("freezes the resolved default model and display name into the copy", () => {
    const thread: Thread = { title: "Local" };
    const shared = buildSharedThread(
      thread,
      PROVIDERS,
      { provider: "provider", id: "default-model" },
      "Shared"
    );

    expect(shared).toEqual({
      title: "Shared",
      model: { provider: "provider", id: "default-model" },
      modelName: "Default Model",
    });
    expect(thread).toEqual({ title: "Local" });
  });

  test("uses the first available model when the default is automatic", () => {
    expect(buildSharedThread({}, PROVIDERS, null)).toMatchObject({
      model: { provider: "provider", id: "default-model" },
      modelName: "Default Model",
    });
  });

  test("preserves an unresolved saved model for a useful viewer fallback", () => {
    const thread: Thread = {
      model: { provider: "missing", id: "legacy-model" },
    };
    expect(buildSharedThread(thread, [], null)).toEqual(thread);
  });
});

/** A fake runtime serving one thread at `path` with its own model metadata. */
function _runtime(
  path: string,
  thread: Thread,
  providers: ModelProviderGroup[],
  defaultModel: ModelConfig | null
): ShareSourceRuntime {
  return {
    fsRead: (requested) =>
      requested === path
        ? Promise.resolve(thread)
        : Promise.reject(new Error(`Thread not found: ${requested}`)),
    availableModels: () => Promise.resolve(providers),
    getDefaultModel: () => Promise.resolve(defaultModel),
  };
}

describe("buildSharedThreadFromRuntime", () => {
  const PATH = "shared/thread.json";
  const localRuntime = _runtime(PATH, { title: "Local" }, PROVIDERS, {
    provider: "provider",
    id: "default-model",
  });
  const remoteProviders = [
    {
      id: "remote-provider",
      name: "Remote Provider",
      models: [_model("remote-provider", "remote-model", "Remote Model")],
    },
  ] satisfies ModelProviderGroup[];
  const remoteRuntime = _runtime(PATH, { title: "Remote" }, remoteProviders, {
    provider: "remote-provider",
    id: "remote-model",
  });

  test("publishes only the selected runtime's thread and model metadata", async () => {
    // Local and remote hold different threads and models at the same path;
    // sharing the remote one must not leak any local data.
    const shared = await buildSharedThreadFromRuntime(remoteRuntime, PATH);
    expect(shared).toEqual({
      title: "Remote",
      model: { provider: "remote-provider", id: "remote-model" },
      modelName: "Remote Model",
    });
    const local = await buildSharedThreadFromRuntime(localRuntime, PATH);
    expect(local.title).toBe("Local");
    expect(local.model).toEqual({ provider: "provider", id: "default-model" });
  });

  test("rejects for a path missing on the selected runtime instead of falling back", async () => {
    const remoteOnly = _runtime(PATH, { title: "Remote" }, [], null);
    await expect(
      buildSharedThreadFromRuntime(remoteOnly, "other/thread.json")
    ).rejects.toThrow("Thread not found: other/thread.json");
  });
});
