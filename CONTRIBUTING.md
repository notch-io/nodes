# Contributing to `notch-io/nodes`

Thank you for contributing to the official **[Notch](https://github.com/notch-io/notch)** node registry! All contributions are licensed under the [Apache License 2.0](LICENSE).

Please also follow the repository rules in [AGENTS.md](AGENTS.md).

---

## 1. Node Folder Contract

Every node must live at `nodes/<nodeName>/`, and `<nodeName>` **must match** `name` in `action.yaml`:

```text
nodes/<nodeName>/
├── README.md        # Usage docs & copy-paste v1 YAML example
├── LICENSE          # Copy of root Apache-2.0 LICENSE
├── action.yaml      # Declarative v1 metadata (apiVersion: 1), kind, ports, params, runs.main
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

## 2. Authoring `action.yaml` (`apiVersion: 1`)

Every v1 `action.yaml` must declare `apiVersion: 1`, `version`, and one of the 3 node kinds (`action`, `trigger`, or `webhook`):

```yaml
apiVersion: 1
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
    type: path        # string | number | boolean | json | path | enum | record | string[]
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
- `enum` (requires `options: [...]`)
- `record` (string-keyed object map)
- `string[]` (array of strings)

---

## 3. `@notch/node-api` v1 Types & Contexts

`@notch/node-api` (`NODE_API_VERSION = 1`) defines a plain-object `Item` model and three context interfaces depending on `kind`:

### Core Data & Error Types

- **`Item`** (`{ json: JsonObject; binary?: Record<string, BinaryRef>; from?: Array<{ input: string; index: number }>; error?: ItemError }`): Plain JSON-serializable object passed between nodes.
- **`BinaryRef`** (`{ readonly id: string; readonly size: number; readonly mimeType: string; readonly fileName?: string }`): Reference to binary payload managed via `ctx.binary`.
- **`Outputs`** (`Item[] | Record<string, Item[]>`): Named port map returned by multi-port `action` nodes (e.g. `{ true: [...], false: [...] }`). Single-port actions can return `Item[]` (mapped to `main`) or `void`.
- **`ItemError`** (`{ message: string; code?: string | number; node?: string; retryable?: boolean; details?: JsonObject }`): Structured error metadata attached on `onError: error`.
- **`NodeErrorLike`** / retryable errors: Throw an `Error` with `err.name = "NodeError"` and `retryable: true` (and optional `code` such as `"429"`, `"5xx"`, `"ETIMEDOUT"`, `"ECONNRESET"`) so `WorkflowExecutor` applies exponential backoff when `retry:` is configured.
- **`HttpResponse`**: `{ status?: number; headers?: Record<string, string>; body?: JsonValue }`
- **`TimerHandle`**: `{ cancel(): void }`
- **`TriggerHandle`**: `{ stop?(): void | Promise<void>; triggerNow?(): void | Promise<void> }`
- **`WebhookResult`**: `{ items?: Item[]; response?: HttpResponse }`

### `Node` Interface

Export a default object satisfying `Node`:

- `kind: action` → `run(ctx: RunContext): Promise<Outputs>` (returning `void` throws)
- `kind: trigger` → `start(ctx: TriggerContext): Promise<TriggerHandle>`
- `kind: webhook` → `handle(ctx: WebhookContext): Promise<WebhookResult>`

### `BaseContext` (shared by `RunContext`, `TriggerContext`, `WebhookContext`)

- `signal: AbortSignal` — cooperative cancellation / timeout signal (forward to `fetch`, `Bun.spawn`, etc.)
- `param<T = unknown>(name: string, itemIndex?: number): Promise<T>` — reads resolved parameter (with `={{ ... }}` already evaluated); async
- `log(level: "info" | "warn" | "error", message: string, data?: JsonValue): void`
- `state: { get(key): Promise<JsonValue | undefined>; set(key, value): Promise<void> }` — atomic persistent per-workflow/node JSON store (1 MB cap); no `delete`
- `http: { fetch(url, init?): Promise<Response> }` — Web `fetch`; no SSRF guard in `Capabilities.ts`

### `RunContext` (`kind: action`)

Extends `BaseContext` with:

- `input(port?: string): readonly Item[]` — input items for this node (method, not a property)
- `each(fn: (item: Item, index: number) => Promise<Item | Item[] | Record<string, Item | Item[]>>): Promise<Outputs>` — iterates items cleanly while preserving order
- `binary: { create(bytes: Uint8Array, mimeType: string, fileName?: string): Promise<BinaryRef>; read(ref: BinaryRef): Promise<Uint8Array> }`
- `process: { run(cmd: string[], options?: { cwd?: string; stdin?: Uint8Array; env?: Record<string, string>; maxBytes?: number }): Promise<{ exitCode: number; stdout: Uint8Array; stderr: Uint8Array }> }`
- `runJavaScript(source: string, input: JsonValue): Promise<JsonValue>`
- `workflows: { run(path: string, items: Item[]): Promise<Item[]> }` — `items` is required
- `respond(response: HttpResponse): void`
- `runId: string`
- `nodeName: string`
- `idempotencyKey(itemIndex: number): string` — `itemIndex` is required
- `onClose(fn: () => void | Promise<void>): void`

Minimal `action` example (`code/index.ts`):

```ts
import type { Node } from "../../../notch-node.d.ts";

export default {
  async run(ctx) {
    return ctx.each(async (item, index) => ({
      json: { ...item.json, idempotencyKey: ctx.idempotencyKey(index) },
      from: [{ input: "main", index }],
    }));
  },
} satisfies Node;
```

### `TriggerContext` (`kind: trigger`)

Extends `BaseContext` with:

- `mode: "manual" | "daemon"` — in `"manual"` mode (`notch run`), emit initial item(s) and return; in `"daemon"` mode (`notch serve`), schedule recurring emissions
- `emit(items: Item[]): Promise<{ accepted: boolean }>`
- `fail(error: Error): void`
- `at(when: Date, fn: () => void | Promise<void>): TimerHandle`
- `every(ms: number, fn: () => void | Promise<void>): TimerHandle`

### `WebhookContext` (`kind: webhook`)

Extends `BaseContext` with:

- `request`: `{ method: string; headers: Record<string, string>; query: Record<string, string>; rawBody: Uint8Array; json<T = unknown>(): T }`
- `safeEqual(a: string, b: string): boolean` — on `ctx`
- `hmac(algorithm: "sha1" | "sha256" | "sha512", key: string, data: Uint8Array): Uint8Array` — on `ctx`

---

## 4. Validating & Testing Nodes Locally

1. **Generate types & type-check:**
   ```bash
   notch nodes types /abs/path/to/nodes/<nodeName>
   ```
2. **Run tests, type-check, and format:**
   ```bash
   # From the repository root
   bun test
   bun check
   bun fmt

   # Or run a single node's tests inside its __tests__ folder
   cd nodes/<nodeName>
   bun test
   ```
   There is no repository-wide `runNodeConformance` suite across `nodes/`; focused tests live inside each node's `__tests__/` folder (for example, `nodes/code/__tests__/code.test.ts` and `nodes/sendMail/__tests__/sendMail.test.ts`). Add automated tests only for important behavior that cannot be verified visually or manually, avoiding trivial one-step or boilerplate tests.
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
