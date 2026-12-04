/**
 * llama-swap as a Pi provider.
 *
 * Pi's built-in llama.cpp provider reads the llama.cpp router catalog, which
 * offers models that are `loaded`, `sleeping`, or `unloaded` with
 * `source: "preset"`. llama-swap reports every model it can start as plain
 * `unloaded`, so the built-in sees one model at a time. This provider reads
 * llama-swap's /v1/models and registers the whole catalog; llama-swap starts a
 * model when the first request reaches it.
 *
 * The endpoint comes from LLAMA_BASE_URL (conf.d/ai/mise.local.toml, which is
 * git-ignored), so no hostname lives in this repo. LLAMA_API_KEY is optional
 * and is sent as a bearer token when set.
 *
 * A shell env is not always there: the paseo and herdr daemons spawn pi from
 * systemd with a fixed Environment= list, so a session started from the phone
 * (or any daemon-launched session) sees no LLAMA_BASE_URL and used to fall back
 * to the localhost default — nothing is listening there, so the first request
 * failed as `ECONNREFUSED 127.0.0.1:9931`. No extra config file for that: the
 * endpoint pi itself persisted in models-store.json is reused, since every model
 * entry carries the baseUrl it was registered with. Precedence: env, then the
 * persisted catalog, then the localhost default. A machine that has never had
 * the env set has no persisted catalog either, so it still needs LLAMA_BASE_URL
 * once (a models.json stub cannot carry the hostname — that file is tracked).
 *
 * The catalog is persisted to models-store.json, so model selection and
 * `pi --list-models` work offline and before the first refresh completes.
 *
 * Capabilities llama-swap publishes are used as-is: n_ctx for the context
 * window, architecture.input_modalities for images. It does not publish the
 * chat template, so the thinking control is named per template below. Getting
 * that wrong is silent: Pi asks pi-ai for `reasoning_effort` only when the
 * model advertises it, so a model that takes effort but is registered as
 * non-reasoning simply has no thinking control at all.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Model, Provider } from "@earendil-works/pi-ai";
import { stream, streamSimple } from "@earendil-works/pi-ai/compat";
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";

const PROVIDER_ID = "llama-cpp";
const DEFAULT_SERVER_URL = "http://127.0.0.1:9931";
const FALLBACK_CONTEXT_WINDOW = 128_000;
const CATALOG_TIMEOUT_MS = 15_000;
/** A cold load on this rig takes ~2 minutes, so only the census waits this long. */
const CENSUS_TIMEOUT_MS = 300_000;

type ChatModel = Model<"openai-completions">;

interface LlamaSwapEntry {
    id: string;
    context_window?: number;
    context_length?: number;
    architecture?: { input_modalities?: string[] };
    meta?: { n_ctx?: number };
}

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

function contextWindow(entry: LlamaSwapEntry): number {
    for (const candidate of [entry.meta?.n_ctx, entry.context_window, entry.context_length]) {
        if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) return candidate;
    }
    return FALLBACK_CONTEXT_WINDOW;
}

/**
 * How a model's template takes a thinking level. llama.cpp publishes this per
 * model from /upstream/<id>/props, but asking an unloaded model cold-loads it and
 * evicts the loaded one: refresh probes only what /running reports, a turn probes
 * only the model it is about to load, and a tracked models.json override answers
 * for cold starts.
 */
type ThinkingConfig =
    | { mode: "none" }
    | { mode: "enable_thinking" }
    | { mode: "reasoning_effort"; levelMap: Record<string, string | null> };

const CANONICAL_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
const NO_THINKING: ThinkingConfig = { mode: "none" };

/** Only the fields this provider reads. A caps rename upstream fails in readProps. */
interface TemplateCaps {
    supports_reasoning_effort?: boolean;
    reasoning_effort_levels?: string[];
}

interface TemplateProps {
    chat_template: string;
    chat_template_caps?: TemplateCaps;
    build_info?: string;
}

interface CachedThinking {
    config: ThinkingConfig;
    build?: string;
}

/**
 * Caps only change when llama.cpp or llama-swap restarts, not when a model is
 * unloaded, so entries survive a swap and the control never flickers. `build`
 * is the version a probe was taken from; a refresh re-probes a loaded model and
 * replaces the entry when the build moved.
 */
const capsCache = new Map<string, CachedThinking>();

function readProps(raw: unknown): TemplateProps {
    const props = raw as { chat_template?: unknown; chat_template_caps?: unknown; build_info?: unknown };
    if (typeof props?.chat_template !== "string") {
        throw new Error("/props returned no chat_template (llama.cpp renamed it?)");
    }
    const caps = props.chat_template_caps as TemplateCaps | undefined;
    if (caps !== undefined && typeof caps.supports_reasoning_effort !== "boolean") {
        throw new Error("/props chat_template_caps lost supports_reasoning_effort");
    }
    return {
        chat_template: props.chat_template,
        chat_template_caps: caps,
        build_info: typeof props.build_info === "string" ? props.build_info : undefined,
    };
}

/** Drop Jinja comments so a documented-but-dead level name cannot be read as support. */
function stripJinjaComments(template: string): string {
    return template.replace(/\{#[\s\S]*?#\}/gu, "");
}

function deriveThinking(props: TemplateProps): ThinkingConfig {
    const caps = props.chat_template_caps;
    const template = stripJinjaComments(props.chat_template);

    if (caps?.supports_reasoning_effort) {
        const found = new Set<string>(caps.reasoning_effort_levels ?? []);
        // The caps list is a derivation and can be narrower than the template: on
        // b12973 it omits "xhigh", which the template maps and serves.
        for (const key of CANONICAL_EFFORTS) {
            if (new RegExp(`["']${key}["']`, "u").test(template)) found.add(key);
        }
        const pick = (prefs: string[], fallback: string) => prefs.find((p) => found.has(p)) ?? fallback;
        return {
            mode: "reasoning_effort",
            levelMap: {
                // Never upgrade "off" to medium: use the lowest level the template names.
                off: pick(["none"], pick(["minimal", "low"], "none")),
                minimal: pick(["minimal", "low"], "low"),
                low: pick(["low", "minimal"], "minimal"),
                medium: pick(["medium", "low"], "low"),
                high: pick(["high", "medium"], "medium"),
                xhigh: pick(["xhigh", "max", "high"], "high"),
            },
        };
    }

    if (/\benable_thinking\b/u.test(template)) return { mode: "enable_thinking" };
    return NO_THINKING;
}

/** Tier 1: a tracked models.json override answers without touching the network. */
let overridesCache: Record<string, any> | undefined;

function modelsJsonOverride(id: string): ThinkingConfig | null {
    if (overridesCache === undefined) {
        overridesCache = {};
        try {
            const file = JSON.parse(readFileSync(join(getAgentDir(), "models.json"), "utf8"));
            overridesCache = file?.providers?.[PROVIDER_ID]?.modelOverrides ?? {};
        } catch {
            overridesCache = {};
        }
    }
    const entry = overridesCache?.[id];
    if (!entry || entry.reasoning === undefined) return null;
    if (entry.thinkingLevelMap && typeof entry.thinkingLevelMap === "object") {
        return { mode: "reasoning_effort", levelMap: entry.thinkingLevelMap };
    }
    // reasoning: true with no map still needs the probe to learn the dialect.
    return entry.reasoning === false ? NO_THINKING : null;
}

async function fetchJson(
    url: string,
    signal?: AbortSignal,
    timeoutMs: number = CATALOG_TIMEOUT_MS,
): Promise<unknown> {
    const headers = apiKey() === "none" ? undefined : { Authorization: `Bearer ${apiKey()}` };
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await fetch(url, {
        headers,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
    return response.json();
}

async function probeThinking(id: string, signal?: AbortSignal): Promise<ThinkingConfig> {
    const props = readProps(
        await fetchJson(`${serverRoot()}/upstream/${encodeURIComponent(id)}/props`, signal),
    );
    const config = deriveThinking(props);
    capsCache.set(id, { config, build: props.build_info });
    return config;
}

/**
 * `active` is the set /running reported, or undefined for a turn: a turn is about
 * to load this model anyway, so probing it cannot evict a model the user wanted.
 */
async function resolveThinking(
    id: string,
    active?: Set<string>,
    revalidate = false,
    signal?: AbortSignal,
): Promise<ThinkingConfig | null> {
    const override = modelsJsonOverride(id);
    if (override) return override;
    const cached = capsCache.get(id);
    // Turn path: a cached answer never touches the network, so no flicker.
    if (cached && !revalidate) return cached.config;
    // Refresh path: unloaded models keep the answer they had; loaded ones re-probe.
    if (active && !active.has(id)) return cached?.config ?? null;
    return probeThinking(id, signal);
}

async function runningModels(signal?: AbortSignal): Promise<Set<string>> {
    try {
        const running = (await fetchJson(`${serverRoot()}/running`, signal)) as {
            running?: { model?: unknown }[];
        };
        return new Set((running?.running ?? []).map((entry) => String(entry?.model)));
    } catch {
        return new Set();
    }
}

/** The model that is actually serving, for "put it back where you found it". */
async function readyModel(): Promise<string | undefined> {
    const running = (await fetchJson(`${serverRoot()}/running`).catch(() => null)) as {
        running?: { model?: unknown; state?: unknown }[];
    } | null;
    const entry = (running?.running ?? []).find((row) => String(row?.state) === "ready");
    return entry ? String(entry.model) : undefined;
}

/** Poll /running so a two-minute cold load reports progress instead of hanging. */
async function awaitReady(id: string, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const running = (await fetchJson(`${serverRoot()}/running`).catch(() => null)) as {
            running?: { model?: unknown; state?: unknown }[];
        } | null;
        const entry = (running?.running ?? []).find((row) => String(row?.model) === id);
        if (String(entry?.state) === "ready") return;
        await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
    throw new Error(`${id} did not become ready in ${Math.round(timeoutMs / 1000)}s`);
}

/** One /running for the whole catalog, not one per model. */
async function catalogThinking(ids: string[], signal?: AbortSignal): Promise<Map<string, ThinkingConfig>> {
    const active = await runningModels(signal);
    const configs = new Map<string, ThinkingConfig>();
    await Promise.all(
        ids.map(async (id) => {
            const config = await resolveThinking(id, active, true, signal).catch((error) => {
                console.warn(`llama-swap: no thinking caps for ${id} (${String(error)})`);
                return capsCache.get(id)?.config ?? null;
            });
            if (config) configs.set(id, config);
        }),
    );
    return configs;
}

/** The three thinking fields on a model, in one place so probes can repatch a model. */
function applyThinking(model: ChatModel, config: ThinkingConfig): ChatModel {
    const compat = { ...model.compat, supportsReasoningEffort: false, thinkingFormat: undefined };
    if (config.mode === "none") return { ...model, reasoning: false, compat };
    if (config.mode === "enable_thinking") {
        return {
            ...model,
            reasoning: true,
            compat: { ...compat, thinkingFormat: "qwen-chat-template" },
            thinkingLevelMap: {
                off: "off",
                minimal: null,
                low: null,
                medium: "medium",
                high: null,
                xhigh: null,
            },
        };
    }
    return {
        ...model,
        reasoning: true,
        compat: { ...compat, supportsReasoningEffort: true },
        thinkingLevelMap: config.levelMap,
    };
}

interface CensusRow {
    id: string;
    config: ThinkingConfig;
    build?: string;
    error?: string;
}

/**
 * Probe every model's template. Sequential on purpose: llama-swap swaps one model
 * at a time, so parallel probes thrash. An override can only express reasoning
 * mode (models.json has no compat.thinkingFormat), so enable_thinking is reported
 * but not recorded and keeps relying on the live probe.
 */
async function censusProbe(ids: string[], step: (id: string) => void): Promise<CensusRow[]> {
    const rows: CensusRow[] = [];
    for (const id of ids) {
        step(id);
        try {
            // /props is what starts the load and does not answer until the model is up:
            // start it, watch /running for progress, then read the answer.
            const pending = fetchJson(
                `${serverRoot()}/upstream/${encodeURIComponent(id)}/props`,
                undefined,
                CENSUS_TIMEOUT_MS,
            );
            await awaitReady(id, CENSUS_TIMEOUT_MS).catch(() => {});
            const props = readProps(await pending);
            const config = deriveThinking(props);
            capsCache.set(id, { config, build: props.build_info });
            rows.push({ id, config, build: props.build_info });
        } catch (error) {
            rows.push({ id, config: NO_THINKING, error: String(error) });
        }
    }
    return rows;
}

function censusWrite(rows: CensusRow[]): { path: string; written: string[]; skipped: string[] } {
    const path = join(getAgentDir(), "models.json");
    const file = JSON.parse(readFileSync(path, "utf8")) as {
        providers?: Record<string, { modelOverrides?: Record<string, unknown> }>;
    };
    const providers = (file.providers ??= {});
    const provider = (providers[PROVIDER_ID] ??= {});
    const overrides = (provider.modelOverrides ??= {});
    const written: string[] = [];
    const skipped: string[] = [];
    for (const row of rows) {
        if (row.error || row.config.mode === "enable_thinking") {
            skipped.push(row.id);
            continue;
        }
        overrides[row.id] =
            row.config.mode === "none"
                ? { reasoning: false }
                : { reasoning: true, thinkingLevelMap: row.config.levelMap };
        written.push(row.id);
    }
    writeFileSync(path, `${JSON.stringify(file, null, 4)}\n`);
    overridesCache = undefined; // this process must re-read the file it just wrote
    return { path, written, skipped };
}

function toModel(entry: LlamaSwapEntry, config: ThinkingConfig = NO_THINKING): ChatModel {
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
            entry.architecture?.input_modalities?.includes("image") === true ? ["text", "image"] : ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: context,
        maxTokens: context,
        compat: {
            supportsStore: false,
            supportsReasoningEffort: false,
            supportsUsageInStreaming: true,
            supportsStrictMode: false,
            maxTokensField: "max_tokens",
        },
    };
    return applyThinking(model, config);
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

export default function llamaSwap(pi: ExtensionAPI) {
    // Live catalog. Restored from models-store.json on startup and replaced by
    // each successful refresh; an unreachable server keeps what is already here.
    let catalog: ChatModel[] = [];

    async function classified(model: ChatModel, options?: { signal?: AbortSignal }): Promise<ChatModel> {
        // Not "if (model.reasoning) return model": models.json can override reasoning
        // and the level map, but not compat.supportsReasoningEffort, so a tier-1 model
        // advertises thinking without the flag pi-ai needs to send reasoning_effort.
        const config = await resolveThinking(model.id, undefined, false, options?.signal).catch(() => null);
        if (!config) return model;
        // Repatch the catalog too, so later turns pick levels from the real map.
        catalog = catalog.map((entry) => (entry.id === model.id ? applyThinking(entry, config) : entry));
        return applyThinking(model, config);
    }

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
                    auth: { apiKey: apiKey(), baseUrl: inferenceUrl() },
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
                // One /running for the whole catalog; only loaded models re-probe.
                const configs = await catalogThinking(
                    entries.map((entry) => entry.id),
                    signal,
                );
                const refreshed = entries.map((entry) =>
                    toModel(entry, configs.get(entry.id) ?? NO_THINKING),
                );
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
        // A model started on demand is unloaded at refresh time, and this request
        // is about to load it, so this is the first safe moment to classify it.
        // Both paths share `classified`: the simple one had no thinking at all.
        stream: async (model, context, options) => stream(await classified(model, options), context, options),
        streamSimple: async (model, context, options) =>
            streamSimple(await classified(model, options), context, options),
    };

    pi.registerProvider(provider);

    pi.registerCommand("llama-swap-census", {
        description: "Probe each llama-swap model's template and record its thinking caps in models.json",
        handler: async (args: string, ctx: ExtensionContext) => {
            const dryRun = args.includes("--dry-run");
            const only = /--only[= ](\S+)/u.exec(args)?.[1]?.split(",").filter(Boolean);
            const entries = await fetchCatalog(AbortSignal.timeout(CATALOG_TIMEOUT_MS));
            // vLLM models have no chat_template_caps endpoint and start a different
            // runtime; they keep their models.json stub.
            const ids = (only ?? entries.map((entry) => entry.id)).filter((id) => !/-vllm$/u.test(id));
            const loaded = await readyModel();

            if (!dryRun && ctx.hasUI) {
                const ok = await ctx.ui.confirm(
                    "llama-swap census",
                    `Load and probe ${ids.length} models one at a time? Each swap evicts the current model; it is reloaded at the end.`,
                );
                if (!ok) return;
            }

            let rows: CensusRow[] = [];
            try {
                rows = await censusProbe(ids, (id) => ctx.ui.setStatus("llama-swap-census", `loading ${id}`));
            } finally {
                // Leave the server on the model it was serving, even after a failure.
                if (loaded) {
                    ctx.ui.setStatus("llama-swap-census", `reloading ${loaded}`);
                    await fetchJson(
                        `${serverRoot()}/upstream/${encodeURIComponent(loaded)}/props`,
                        undefined,
                        CENSUS_TIMEOUT_MS,
                    ).catch(() => {});
                }
            }

            const result = dryRun ? null : censusWrite(rows);
            const summary = rows
                .map((row) => {
                    if (row.error) return `${row.id}: FAILED ${row.error}`;
                    if (row.config.mode === "enable_thinking")
                        return `${row.id}: enable_thinking (live probe only)`;
                    if (row.config.mode === "none") return `${row.id}: no thinking control`;
                    return `${row.id}: reasoning_effort ${Object.values(row.config.levelMap).join("/")}`;
                })
                .join("\n");
            ctx.ui.setStatus(
                "llama-swap-census",
                dryRun ? "dry run" : `wrote ${result?.written.length ?? 0}`,
            );
            for (const line of summary.split("\n")) ctx.ui.notify(line, "info");
            if (result) {
                ctx.ui.notify(
                    `${result.path}: wrote ${result.written.length}, skipped ${result.skipped.length}. Restart pi to apply.`,
                    "info",
                );
            } else {
                ctx.ui.notify("dry run: nothing written", "info");
            }
        },
    });
}
