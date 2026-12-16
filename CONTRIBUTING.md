# Contributing to `notch-io/nodes`

Thank you for contributing to the official **[Notch](https://github.com/notch-io/notch)** node registry! All contributions are licensed under the [Apache License 2.0](LICENSE).

Please also follow the repository rules in [AGENTS.md](AGENTS.md).

---

## 1. Node Folder Contract

Every node must live at `nodes/<nodeName>/`, and `<nodeName>` **must match** `name` in `action.yaml`:

```text
nodes/<nodeName>/
├── README.md        # Usage docs & copy-paste notch: 1 workflow YAML example
├── LICENSE          # Copy of root Apache-2.0 LICENSE
├── action.yaml      # Declarative v1 metadata (api: 1), kind, ports, params, runs.main
└── code/
    └── index.ts     # Default-exported v1 Node implementation
```

### Zero Notch Runtime Imports
Nodes **must never** import runtime code from `@notch/*` packages. Use `import type` only (which is erased at runtime).

To get full TypeScript autocomplete and type-checking inside any node directory, generate a standalone `notch-node.d.ts` file with:

```bash
notch nodes types /abs/path/to/nodes/<nodeName>
```

Or import types from `@notch/node-api` when type-checking inside a workspace that has `@notch/node-api` linked:

```ts
import type { Node, RunContext, TriggerContext, WebhookContext, Item, BinaryRef, Outputs } from "../notch-node";
// or: import type { Node } from "@notch/node-api";
```

### Prefer Bun Built-ins (Recommended, Not Mandatory)
Using only **Bun built-ins** (`fetch`, `Bun.spawn`, `Bun.CryptoHasher`, `HTMLRewriter`, `Bun.file`, `Bun.YAML.parse`) with zero external dependencies is strongly recommended so nodes stay fast, portable, and lean—**however, it is not mandatory** if a node genuinely requires an external package or tool.

---

## 2. Authoring `action.yaml` (`api: 1`)

Every v1 `action.yaml` must declare `api: 1`, `version`, and one of the 3 node kinds (`action`, `trigger`, or `webhook`):

```yaml
api: 1
name: myNode
version: 1.0.0
description: Concise summary of what this node does.
kind: action          # action | trigger | webhook
inputs:
  - main
outputs:
  - main
params:
  targetPath:
    type: path        # string | number | boolean | json | path | enum | array
    required: true
    description: Absolute, @data/..., or @workflow/... path to process.
runs:
  main: code/index.ts
```

### Dynamic Output Ports
Routers can declare static port arrays or dynamic ports derived from a parameter:

```yaml
outputs:
  fromParam: cases    # Reads array parameter `cases` to create named output ports
  extra:
    - fallback        # Always appends these static ports
```

> **YAML gotcha:** Always quote `"true"` and `"false"` in `outputs:` (e.g., `if` node) so `Bun.YAML.parse` parses them as strings instead of booleans.

### Parameter Types (`params`)
Supported `type` values in `action.yaml`:
- `string`
- `number`
- `boolean`
- `json`
- `path` (enforces absolute path, `@data/...`, or `@workflow/...` with no `..` traversal)
- `enum` (requires `values: [...]`)
- `array`

---

## 3. `@notch/node-api` v1 Types & Contexts

`@notch/node-api` (`NODE_API_VERSION = 1`) defines a plain-object `Item` model and three context interfaces depending on `kind`:

### Core Data & Error Types
- **`Item`** (`Record<string, unknown>`): Plain JSON-serializable object passed between nodes.
- **`BinaryRef`** (`{ id: string; mimeType: string; size: number; name?: string }`): Reference to binary payload managed via `ctx.binary`.
- **`Outputs`** (`Record<string, Item[]>`): Named port map returned by multi-port `action` nodes (e.g. `{ true: [...], false: [...] }`). Single-port actions can return `Item[]` (mapped to `main`) or `void`.
- **`ItemError`** (`{ message: string; code?: string; retryable?: boolean; node?: string }`): Structured error metadata attached on `onError: error`.
- **`NodeErrorLike`** / retryable errors: Throw an `Error` with `retryable: true` (and optional `code` such as `"429"`, `"5xx"`, `"ETIMEDOUT"`, `"ECONNRESET"`) so `WorkflowExecutor` applies exponential backoff when `retry:` is configured.
- **`HttpResponse`**: `{ status: number; headers: Record<string, string>; body: Uint8Array; text(): string; json<T = unknown>(): T }`
- **`TimerHandle`**: `{ cancel(): void }`
- **`TriggerHandle`**: `{ stop(): void | Promise<void> }`
- **`WebhookResult`**: `{ status?: number; headers?: Record<string, string>; body?: unknown; items?: Item[] }`

### `Node` Interface
Export a default object satisfying `Node`:
- `kind: action` → `run(ctx: RunContext): Promise<Item[] | Outputs | void>`
- `kind: trigger` → `start(ctx: TriggerContext): Promise<TriggerHandle>`
- `kind: webhook` → `handle(ctx: WebhookContext): Promise<WebhookResult>`

### `BaseContext` (shared by `RunContext`, `TriggerContext`, `WebhookContext`)
- `signal: AbortSignal` — cooperative cancellation / timeout signal (forward to `fetch`, `Bun.spawn`, etc.)
- `param<T = unknown>(name: string, itemIndex?: number): T` — reads resolved parameter (with `={{ ... }}` already evaluated)
- `log: { info(msg, data?): void; warn(msg, data?): void; error(msg, data?): void }`
- `state: { get<T = unknown>(key): Promise<T | undefined>; set<T = unknown>(key, value): Promise<void>; delete(key): Promise<void> }` — atomic persistent per-workflow/node JSON store (1 MB cap)
- `http: { fetch(url, init?): Promise<HttpResponse> }` — SSRF-guarded HTTP client

### `RunContext` (`kind: action`)
Extends `BaseContext` with:
- `input: Item[]` — input items for this node
- `each(fn: (item: Item, index: number) => Promise<Item | Item[] | void> | Item | Item[] | void): Promise<Item[]>` — iterates items cleanly while preserving order
- `binary: { put(bytes, opts: { mimeType: string; name?: string }): Promise<BinaryRef>; get(ref: BinaryRef): Promise<Uint8Array> }`
- `process: { run(cmd, args, opts?): Promise<{ code: number; stdout: string; stderr: string }> }`
- `runJavaScript(code: string, input: Item[]): Promise<Item[]>`
- `workflows: { run(path: string, input?: Item[]): Promise<Item[]> }`
- `respond(res: { status?: number; headers?: Record<string, string>; body?: unknown }): void`
- `runId: string`
- `nodeName: string`
- `idempotencyKey(itemIndex?: number): string`
- `onClose(fn: () => void | Promise<void>): void`

Minimal `action` example (`code/index.ts`):

```ts
import type { Node } from "../notch-node";

export default {
  async run(ctx) {
    return ctx.each(async (item, index) => ({
      ...item,
      idempotencyKey: ctx.idempotencyKey(index),
    }));
  },
} satisfies Node;
```

### `TriggerContext` (`kind: trigger`)
Extends `BaseContext` with:
- `mode: "once" | "daemon"` — in `"once"` mode (`notch run`), emit initial item(s) and return; in `"daemon"` mode (`notch serve`), schedule recurring emissions
- `emit(items: Item[]): Promise<void>`
- `fail(error: Error): void`
- `at(ms: number, fn: () => void | Promise<void>): TimerHandle`
- `every(ms: number, fn: () => void | Promise<void>): TimerHandle`

### `WebhookContext` (`kind: webhook`)
Extends `BaseContext` with:
- `request`: `{ method: string; path: string; headers: Record<string, string>; query: Record<string, string>; rawBody: Uint8Array; json<T = unknown>(): T; text(): string; safeEqual(a: string, b: string): boolean; hmac(algorithm: "sha256" | "sha1", secret: string): string }`

---

## 4. Validating & Testing Nodes Locally

1. **Generate types & type-check:**
   ```bash
   notch nodes types /abs/path/to/nodes/<nodeName>
   ```
2. **Run the repository conformance test suite:**
   ```bash
   bun test
   ```
   This runs `runNodeConformance` across every node in `nodes/`.
3. **Validate with the `notch` CLI:**
   ```bash
   # Install your local node into ~/.notch/custom-nodes/
   notch nodes install /abs/path/to/nodes/<nodeName>

   # Inspect action.yaml metadata, ports, and parameters
   notch nodes info <nodeName>

   # Validate or run a notch: 1 test workflow
   notch validate /abs/path/to/test-workflow.yaml
   notch run /abs/path/to/test-workflow.yaml

   # Clean up custom install when done testing
   notch nodes uninstall <nodeName>
   ```

---

## 5. Coding & Commit Rules

1. **Casing & Style:** Follow [AGENTS.md](AGENTS.md) (`camelCase` for variables/functions/methods, `PascalCase` for types/interfaces/classes).
2. **Atomic Commits:** Keep commits small and logically separated (one node or one logical change per commit).
3. **Conventional Commits:** Use `type(scope): subject` (e.g. `feat(nodes): add slack node`, `fix(httpRequest): handle empty body`, `docs(contributing): document v1 node-api types`) with a detailed commit body explaining **what** changed and **why**.
