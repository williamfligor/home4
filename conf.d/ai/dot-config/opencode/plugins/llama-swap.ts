/**
 * llama-swap provider for OpenCode.
 *
 * Registers every model published by llama-swap's `/v1/models` under `llama-cpp`,
 * reading context limits, image input, and `meta.llamaswap.reasoning` dialects
 * while models are cold so selecting one never requires probing `/props`.
 *
 * Endpoint precedence: `LLAMA_BASE_URL` -> persisted URL from the last online
 * refresh -> `http://127.0.0.1:9931`. Persisting the URL lets background-service
 * or daemon sessions without shell env reach the remote llama-swap host.
 */

import { Model, Plugin, Provider } from "@opencode/plugin";

const PROVIDER_ID = Provider.ID.make("llama-cpp");
const PACKAGE = "@opencode/ai/providers/openai-compatible";
const DEFAULT_SERVER_URL = "http://127.0.0.1:9931";
const FALLBACK_CONTEXT_WINDOW = 128_000;
const MAX_OUTPUT_TOKENS = 32_768;
const CATALOG_TIMEOUT_MS = 15_000;
const REFRESH_INTERVAL_MS = 10 * 60_000;
const STORAGE_KEY = "catalog";
const LEVEL_ORDER = ["off", "minimal", "low", "medium", "high", "xhigh"] as const;

interface ReasoningMetadata {
    dialect?: "none" | "reasoning_effort" | "enable_thinking";
    map?: Record<string, string | null>;
}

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

interface StoredCatalog {
    serverUrl?: string;
    entries?: LlamaSwapEntry[];
    checkedAt?: number;
}

interface ModelVariant {
    id: string;
    body?: Record<string, unknown>;
}

function normalizeRoot(url: string): string {
    return url.trim().replace(/\/+$/u, "").replace(/\/v1$/u, "");
}

function resolveServerRoot(persistedUrl?: string): string {
    const raw = process.env.LLAMA_BASE_URL?.trim() || persistedUrl?.trim() || DEFAULT_SERVER_URL;
    return normalizeRoot(raw);
}

function apiKey(): string {
    return process.env.LLAMA_API_KEY?.trim() || "none";
}

function contextWindow(entry: LlamaSwapEntry): number {
    for (const candidate of [
        entry.capabilities?.context,
        entry.context_length,
        entry.context_window,
        entry.meta?.n_ctx,
        entry.meta?.llamaswap?.context,
    ]) {
        if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) {
            return candidate;
        }
    }
    return FALLBACK_CONTEXT_WINDOW;
}

function buildVariants(entry: LlamaSwapEntry): { variants: ModelVariant[]; reasoning: boolean } {
    const declared = entry.meta?.llamaswap?.reasoning;
    if (declared?.dialect === "reasoning_effort" && declared.map) {
        const seen = new Set<string>();
        const ordered = [...LEVEL_ORDER, ...Object.keys(declared.map)].filter((level) => {
            if (seen.has(level) || !(level in declared.map!)) return false;
            seen.add(level);
            return true;
        });
        const variants: ModelVariant[] = [];
        for (const level of ordered) {
            const value = declared.map[level];
            if (typeof value === "string") {
                variants.push({ id: level, body: { reasoning_effort: value } });
            }
        }
        return { variants, reasoning: variants.length > 0 };
    }
    if (declared?.dialect === "enable_thinking") {
        return {
            variants: [
                { id: "off", body: { chat_template_kwargs: { enable_thinking: false } } },
                { id: "on", body: { chat_template_kwargs: { enable_thinking: true } } },
            ],
            reasoning: true,
        };
    }
    // Undeclared models omit variants rather than guessing a template dialect
    return { variants: [], reasoning: false };
}

function toModel(entry: LlamaSwapEntry, baseURL: string) {
    const context = contextWindow(entry);
    const output = Math.min(Math.floor(context / 2), MAX_OUTPUT_TOKENS);
    const hasImage =
        entry.architecture?.input_modalities?.includes("image") === true ||
        entry.capabilities?.in?.includes("image") === true;
    const { variants, reasoning } = buildVariants(entry);

    return {
        ...Model.Info.default(PROVIDER_ID, Model.ID.make(entry.id)),
        name: entry.id,
        package: PACKAGE,
        settings: {
            baseURL,
            apiKey: apiKey(),
        },
        compatibility: {
            maxTokensField: "max_tokens" as const,
            streamUsage: true,
            ...(reasoning ? { reasoningField: "reasoning_content" as const } : {}),
        },
        capabilities: {
            tools: true,
            input: hasImage ? ["text", "image"] : ["text"],
            output: ["text"],
        },
        variants,
        cost: [],
        limit: { context, output },
    };
}

function isLlamaSwapEntry(value: unknown): value is LlamaSwapEntry {
    return typeof value === "object" && value !== null && typeof (value as LlamaSwapEntry).id === "string";
}

async function fetchCatalog(serverRoot: string): Promise<LlamaSwapEntry[]> {
    const headers = new Headers();
    const key = apiKey();
    if (key !== "none") headers.set("Authorization", `Bearer ${key}`);
    const response = await fetch(`${serverRoot}/v1/models`, {
        headers,
        signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`llama-swap returned HTTP ${response.status}`);
    const payload = (await response.json()) as { data?: unknown };
    const entries = Array.isArray(payload.data) ? payload.data.filter(isLlamaSwapEntry) : [];
    entries.sort((left, right) => left.id.localeCompare(right.id));
    return entries;
}

export default Plugin.define({
    id: "llama-swap",
    async setup(ctx) {
        const stored = (await ctx.storage.get(STORAGE_KEY)) as StoredCatalog | undefined;
        let persistedUrl = typeof stored?.serverUrl === "string" ? stored.serverUrl : undefined;
        let entries: LlamaSwapEntry[] = Array.isArray(stored?.entries)
            ? stored.entries.filter(isLlamaSwapEntry)
            : [];
        let serverRoot = resolveServerRoot(persistedUrl);

        await ctx.provider.transform((editor) => {
            const baseURL = `${serverRoot}/v1`;
            editor.add({
                info: {
                    ...Provider.Info.empty(PROVIDER_ID),
                    name: "llama.cpp (llama-swap)",
                    activation: "enabled",
                    package: PACKAGE,
                    settings: {
                        baseURL,
                        apiKey: apiKey(),
                    },
                    compatibility: {
                        maxTokensField: "max_tokens",
                        streamUsage: true,
                    },
                },
                models: entries.map((entry) => toModel(entry, baseURL)),
            });
        });

        const refresh = async (): Promise<void> => {
            const targetRoot = resolveServerRoot(persistedUrl);
            try {
                const fetched = await fetchCatalog(targetRoot);
                // Keep the cached catalog across llama-swap restarts that answer 200 with an empty list
                if (fetched.length === 0) return;
                entries = fetched;
                serverRoot = targetRoot;
                persistedUrl = targetRoot;
                await ctx.storage.set(STORAGE_KEY, {
                    serverUrl: targetRoot,
                    entries: fetched,
                    checkedAt: Date.now(),
                });
                await ctx.provider.reload();
            } catch (error) {
                if (entries.length === 0) {
                    console.warn(`llama-swap: ${String(error)}`);
                }
            }
        };

        await refresh();

        const timer = setInterval(() => {
            void refresh();
        }, REFRESH_INTERVAL_MS);
        if (typeof timer.unref === "function") timer.unref();

        return () => clearInterval(timer);
    },
});
