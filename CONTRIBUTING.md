# Contributing to `notch-io/nodes`

Thank you for contributing to the official **[Notch](https://github.com/notch-io/notch)** node registry! All contributions are licensed under the [Apache License 2.0](LICENSE).

Please also follow the repository rules in [AGENTS.md](AGENTS.md).

---

## 1. Node Folder Contract

Every node must live at `nodes/<nodeName>/`, and the folder name `<nodeName>` **must match** the `name` field in `action.yaml`:

```text
nodes/<nodeName>/
├── README.md        # Usage docs & copy-paste workflow YAML example
├── LICENSE          # Copy of root Apache-2.0 LICENSE
├── action.yaml      # Declarative metadata, kind, ports, params, runs.main
└── code/
    └── index.ts     # Default-exported INodeType implementation
```

### Zero Notch Runtime Imports
Nodes must not import runtime code from `@notch/*` packages. Use `import type` only if you want TypeScript type-checking (which is erased at runtime).

### Prefer Bun Built-ins (Recommended, Not Mandatory)
Using only **Bun built-ins** (`fetch`, `Bun.spawn`, `Bun.CryptoHasher`, `HTMLRewriter`, `Bun.file`, `Bun.YAML.parse`) with zero external dependencies is strongly recommended so nodes stay fast, portable, and lean—**however, it is not mandatory** if a node genuinely requires an external package or tool.

---

## 2. Authoring `action.yaml` & `code/index.ts`

Choose one of the 4 node kinds in `action.yaml`:
- `action` — implements `execute()`, transforms or fetches data, returns `INodeExecutionData[][] | null`
- `router` — implements `execute()`, routes items across named output ports
- `webhook` — implements `webhook()`, handles HTTP requests on `DaemonServer`
- `trigger` — implements `trigger()`, emits items via `this.emit()` and returns `{ closeFunction }`

```yaml
name: myNode
description: Concise summary of what this node does.
kind: action
inputs:
  - main
outputs:
  - main
params:
  targetPath:
    type: path       # Enforces path.isAbsolute() automatically
    required: true
    description: Absolute path to process.
runs:
  main: code/index.ts
```

> **YAML gotcha:** Always quote `"true"` and `"false"` in `outputs:` (e.g., `if` router) so `Bun.YAML.parse` parses them as strings instead of booleans.

Minimal `code/index.ts`:

```ts
export default {
  async execute() {
    const items = this.getInputData(0);
    return [
      items.map((item, idx) => ({
        json: {
          ...item.json,
          idempotencyKey: this.getIdempotencyKey(idx),
        },
        pairedItem: { item: idx },
      })),
    ];
  },
};
```

- **Binary data:** Prefer `this.toBinaryJson(bytes, mimeType, fileName)` and `this.fromBinaryJson(binary)` over writing temporary files.
- **Transient errors:** Tag retryable HTTP/network errors with `err.code` (`429`, `5xx`, `ETIMEDOUT`, `ECONNRESET`) and `err.transient = true` so `WorkflowExecute` applies exponential backoff when `retry.retryOnFail` is enabled.

---

## 3. Validating Actions Locally with `notch`

Validate your node directly with the `notch` CLI before committing:

```bash
# 1. Install and validate your local node folder into ~/.notch/custom-nodes/
notch nodes install /abs/path/to/nodes/<nodeName>

# 2. Verify action.yaml metadata, ports, and parameters
notch nodes info <nodeName>

# 3. Run a test workflow that exercises the node
notch run /abs/path/to/test-workflow.yaml

# 4. Clean up the custom install when done testing
notch nodes uninstall <nodeName>
```

---

## 4. Coding & Commit Rules

1. **Casing & Style:** Follow [AGENTS.md](AGENTS.md) (`camelCase` for variables/functions/methods, `PascalCase` for types/interfaces/classes).
2. **Atomic Commits:** Keep commits small and logically separated (one node or one logical change per commit).
3. **Conventional Commits:** Use `type(scope): subject` (e.g. `feat(nodes): add slack node`, `fix(httpRequest): handle empty body`, `docs(readme): update install example`) with a detailed commit body explaining **what** changed and **why**.
