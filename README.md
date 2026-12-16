# Notch Nodes (`notch-io/nodes`)

Official node registry for **[Notch](https://github.com/notch-io/notch)**—self-contained, declarative workflow nodes under `nodes/<name>/`.

## Installation

Install the full official node pack into `~/.notch/nodes/` using the `notch` CLI:

```bash
# Install official nodes from notch-io/nodes
notch nodes install

# Update installed official nodes
notch nodes update

# Inspect installed nodes and their schemas
notch nodes list
notch nodes info httpRequest

# Uninstall the official node pack (preserves ~/.notch/custom-nodes/)
notch nodes uninstall
```

## Repository Layout

Every node lives in `nodes/<name>/`, where `<name>` matches the `name` field in `action.yaml`:

```text
nodes/<name>/
├── README.md        # Usage docs & copy-paste notch: 1 YAML example
├── LICENSE          # Apache-2.0 license
├── action.yaml      # Declarative v1 metadata (api: 1), kind, ports, params, runs.main
└── code/
    └── index.ts     # Default-exported v1 Node implementation
```

## Contributing

Want to add or improve a node? Read [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md), and run `bun test` to verify conformance across all nodes.

## License

Licensed under the [Apache License 2.0](LICENSE).
