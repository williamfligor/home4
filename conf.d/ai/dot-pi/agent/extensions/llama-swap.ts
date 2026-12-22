/**
 * llama-swap as a Pi provider.
 *
 * Pi's built-in llama.cpp provider sees one model at a time, because llama-swap reports
 * every model it can start as plain `unloaded`. This provider reads llama-swap's
 * /v1/models and registers the whole catalog. llama-swap starts a model when the first
 * request reaches it.
 *
 * The endpoint comes from LLAMA_BASE_URL (conf.d/ai/mise.local.toml, git-ignored, so no
 * hostname lives in this repo). Daemon-launched sessions carry no shell env, so the
 * endpoint persisted in models-store.json is the second source; every model entry holds
 * the baseUrl it was registered with. A machine with no persisted catalog still needs
 * LLAMA_BASE_URL once. LLAMA_API_KEY is optional and sent as a bearer token when set.
 *
 * The catalog is persisted, so model selection and `pi --list-models` work offline.
 *
 * Everything else is read from the catalog, because llama-swap publishes it: the window
 * (`capabilities.context` -> `context_length`), image input (`capabilities.in` ->
 * `architecture.input_modalities`) and the thinking dialect (`metadata.reasoning` ->
 * `meta.llamaswap.reasoning`). All three answer while a model is COLD; asking the model
 * itself (`/props`) cold-loads it and evicts whatever was loaded, which is why this file
 * no longer probes anything.
 *
 * The contract is therefore: a model that declares no `metadata.reasoning.dialect` gets
 * no thinking control. That is deliberate — the alternative was a silent no-op control
 * for models whose template takes a level this provider guessed wrong. `/llama-swap-census`
 * lists the undeclared ones.
 */

import type { Model, Provider } from "@earendil-works/pi-ai";
import { stream, streamSimple } from "@earendil-works/pi-ai/compat";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const PROVIDER_ID = "llama-cpp";
const DEFAULT_SERVER_URL = "http://127.0.0.1:9931";
const FALLBACK_CONTEXT_WINDOW = 128_000;
const CATALOG_TIMEOUT_MS = 15_000;

type ChatModel = Model<"openai-completions">;

/** The subset of a llama-swap model entry this provider reads. */
interface LlamaSwapEntry {
    id: string;
    context_length?: number;
    context_window?: number;
    architecture?: { input_modalities?: string[] };
    capabilities?: { context?: number; in?: string[] };
    meta?: {
        n_ctx?: number;
        llamaswap?: { reasoning?: ReasoningMetadata; context?: number };
    };
}

/** What the compose declares under `metadata.reasoning` (passed through verbatim). */
interface ReasoningMetadata {
    dialect?: "none" | "reasoning_effort" | "enable_thinking";
    /** pi thinking level -> provider value; null hides a level. */
    map?: Record<string, string | null>;
}

type ThinkingConfig =
    | { mode: "none" }
    | { mode: "enable_thinking"; levelMap?: Record<string, string | null> }
    | { mode: "reasoning_effort"; levelMap: Record<string, string | null> };

const NO_THINKING: ThinkingConfig = { mode: "none" };

/** The one dialect llama.cpp has that spells itself differently: enable_thinking. */
const ENABLE_THINKING_MAP: Record<string, string | null> = {
    off: "off",
    minimal: null,
    low: null,
    medium: "medium",
    high: null,
    xhigh: null,
};

/**
 * Endpoint learned from the catalog pi persisted last time, for launch paths
 * that carry no shell env (systemd-spawned daemons). Set from `stored.models`
 * before the first fetch, so it also applies to that fetch.
 */
let learnedServerUrl: string | undefined;

/** LLAMA_BASE_URL without a trailing slash or /v1, so both forms work. */
function serverRoot(): string {
    const configured = process.env.LLAMA_BASE_URL?.trim() || learnedServerUrl || DEFAULT_SERVER_URL;
    return configured.replace(/\/+$/u, "").replace(/\/v1$/u, "");
}

function inferenceUrl(): string {
    return `${serverRoot()}/v1`;
}

/** llama-swap is usually keyless; a non-"none" key is sent as a bearer token. */
function apiKey(): string {
    return process.env.LLAMA_API_KEY?.trim() || "none";
}

/**
 * llama-swap publishes `capabilities.context` even while the model is unloaded,
 * falling back to whatever the backend reported the last time it ran. Selector
 * entries carry no capabilities, so they declare their shared floor as
 * metadata.context; anything with none of these gets FALLBACK_CONTEXT_WINDOW.
 */
function contextWindow(entry: LlamaSwapEntry): number | null {
    for (const candidate of [
        entry.capabilities?.context,
        entry.context_length,
        entry.context_window,
        entry.meta?.n_ctx,
        entry.meta?.llamaswap?.context,
    ]) {
        if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) return candidate;
    }
    return null;
}

function reasoningConfig(entry: LlamaSwapEntry): ThinkingConfig {
    const declared = entry.meta?.llamaswap?.reasoning;
    if (declared?.dialect === "reasoning_effort" && declared.map) {
        return { mode: "reasoning_effort", levelMap: declared.map };
    }
    if (declared?.dialect === "enable_thinking") {
        return { mode: "enable_thinking", levelMap: declared.map ?? ENABLE_THINKING_MAP };
    }
    return NO_THINKING;
}

/** The three thinking fields on a model: reasoning, the level map, and the wire dialect. */
function applyThinking(model: ChatModel, config: ThinkingConfig): ChatModel {
    const compat = { ...model.compat, supportsReasoningEffort: false, thinkingFormat: undefined };
    if (config.mode === "none") return { ...model, reasoning: false, compat };
    if (config.mode === "enable_thinking") {
        return {
            ...model,
            reasoning: true,
            compat: { ...compat, thinkingFormat: "qwen-chat-template" },
            thinkingLevelMap: config.levelMap ?? ENABLE_THINKING_MAP,
        };
    }
    return {
        ...model,
        reasoning: true,
        compat: { ...compat, supportsReasoningEffort: true },
        thinkingLevelMap: config.levelMap,
    };
}

function toModel(entry: LlamaSwapEntry): ChatModel {
    const context = contextWindow(entry);
    const model: ChatModel = {
        type: "chat",
        id: entry.id,
        name: entry.id,
        provider: PROVIDER_ID,
        api: "openai-completions",
        baseUrl: inferenceUrl(),
        reasoning: false,
        input:
            entry.architecture?.input_modalities?.includes("image") === true ||
            entry.capabilities?.in?.includes("image") === true
                ? ["text", "image"]
                : ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: context ?? FALLBACK_CONTEXT_WINDOW,
        maxTokens: context ?? FALLBACK_CONTEXT_WINDOW,
        compat: {
            supportsStore: false,
            supportsReasoningEffort: false,
            supportsUsageInStreaming: true,
            supportsStrictMode: false,
            maxTokensField: "max_tokens",
        },
    };
    return applyThinking(model, reasoningConfig(entry));
}

function isChatModel(value: unknown): value is ChatModel {
    const model = value as ChatModel | undefined;
    return model?.provider === PROVIDER_ID && model.api === "openai-completions";
}

async function fetchCatalog(signal: AbortSignal): Promise<LlamaSwapEntry[]> {
    const headers = new Headers();
    const key = apiKey();
    if (key !== "none") headers.set("Authorization", `Bearer ${key}`);
    const response = await fetch(`${inferenceUrl()}/models`, {
        headers,
        signal: AbortSignal.any([signal, AbortSignal.timeout(CATALOG_TIMEOUT_MS)]),
    });
    if (!response.ok) throw new Error(`llama-swap returned HTTP ${response.status}`);
    const payload = (await response.json()) as { data?: unknown };
    const entries = Array.isArray(payload.data) ? payload.data : [];
    return entries.filter(
        (entry): entry is LlamaSwapEntry =>
            typeof entry === "object" && entry !== null && typeof (entry as LlamaSwapEntry).id === "string",
    );
}

/** Why a model got no thinking control, or null when it declared one. */
function undeclaredReason(entry: LlamaSwapEntry): string | null {
    const dialect = entry.meta?.llamaswap?.reasoning?.dialect;
    if (dialect === "none") return null;
    if (dialect === "reasoning_effort" && entry.meta?.llamaswap?.reasoning?.map) return null;
    if (dialect === "enable_thinking") return null;
    return dialect ? `dialect "${dialect}" has no level map` : "no metadata.reasoning.dialect";
}

export default function llamaSwap(pi: ExtensionAPI) {
    // Live catalog. Restored from models-store.json on startup and replaced by
    // each successful refresh; an unreachable server keeps what is already here.
    let catalog: ChatModel[] = [];

    const provider: Provider<"openai-completions"> = {
        id: PROVIDER_ID,
        name: "llama.cpp (llama-swap)",
        baseUrl: inferenceUrl(),
        auth: {
            apiKey: {
                name: "llama-swap server",
                // Env-only setup: the URL is the credential, the key is optional.
                check: async () => ({ type: "api_key", source: "LLAMA_BASE_URL" }),
                resolve: async () => ({
                    auth: { apiKey: apiKey() },
                    env: { LLAMA_BASE_URL: serverRoot() },
                    source: "LLAMA_BASE_URL",
                }),
            },
        },
        getModels: () => catalog,
        async refreshModels({ allowNetwork, signal, stored, publish }) {
            const restored = (stored?.models ?? []).filter(isChatModel);
            if (restored.length > 0) {
                if (!process.env.LLAMA_BASE_URL?.trim()) {
                    learnedServerUrl = restored[0]?.baseUrl;
                    provider.baseUrl = inferenceUrl();
                }
                await publish({ update: () => (catalog = restored) });
            }
            if (!allowNetwork || signal.aborted) return;
            try {
                const entries = await fetchCatalog(signal);
                if (signal.aborted) return;
                const refreshed = entries.map(toModel);
                refreshed.sort((left, right) => left.id.localeCompare(right.id));
                // A 200 with zero usable models is not a catalog: llama-swap does
                // that mid-restart, and a proxy can return a valid-looking empty
                // payload. Persisting it would overwrite the good catalog in
                // models-store.json and leave a later cold start with nothing.
                if (refreshed.length === 0) {
                    if (catalog.length > 0) {
                        console.warn("llama-swap: keeping the previous catalog (empty response)");
                        return;
                    }
                    throw new Error("llama-swap returned no usable models");
                }
                await publish({
                    persist: { models: refreshed, checkedAt: Date.now() },
                    update: () => (catalog = refreshed),
                });
            } catch (error) {
                if (signal.aborted) throw error;
                // Keep a usable list; only a cold start with no server reports.
                if (catalog.length === 0) throw error;
                console.warn(`llama-swap: keeping the previous catalog (${String(error)})`);
            }
        },
        // Nothing to classify per turn: the dialect and the window are in the
        // catalog, so a cold model is already correct before it is loaded.
        stream: async (model, context, options) => stream(model, context, options),
        streamSimple: async (model, context, options) => streamSimple(model, context, options),
    };

    pi.registerProvider(provider);

    pi.registerCommand("llama-swap-census", {
        description: "Report what each llama-swap model declares: window, image input, thinking dialect",
        handler: async (_args: string, ctx) => {
            const entries = await fetchCatalog(AbortSignal.timeout(CATALOG_TIMEOUT_MS));
            const rows = entries.map((entry) => {
                const window = contextWindow(entry);
                const undeclared = undeclaredReason(entry);
                const images = entry.architecture?.input_modalities?.includes("image") === true;
                const dialect = entry.meta?.llamaswap?.reasoning?.dialect ?? "—";
                return {
                    id: entry.id,
                    line: `${entry.id}: ctx ${window ?? "UNDECLARED"} · ${images ? "text+image" : "text"} · thinking ${undeclared ? `NONE (${undeclared})` : dialect}`,
                    bad: window === null || undeclared !== null,
                };
            });
            for (const row of rows) ctx.ui.notify(row.line, row.bad ? "warning" : "info");
            const bad = rows.filter((row) => row.bad).length;
            ctx.ui.notify(
                bad === 0
                    ? `${rows.length} models declared; nothing to fix`
                    : `${bad}/${rows.length} models are missing declarations — add capabilities/metadata in the ai compose`,
                bad === 0 ? "info" : "warning",
            );
        },
    });
}
