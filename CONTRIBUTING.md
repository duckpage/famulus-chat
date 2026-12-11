# Contributing to @duckpage/famulus-chat

Thanks! Bug reports, fixes and documentation are welcome. The workflow — **issue → branch → verify → PR** — is in
[AGENTS.md](AGENTS.md) and applies to people and agents alike; how to build and try the module is in
[docs/development.md](docs/development.md).

- TypeScript strict, Node 22: `npm run build` must pass.
- Comments are one line and say why.
- Nothing phones home: the module opens only the connections the user configures.
- Never commit secrets, hostnames or customer data — not in code, examples or docs.

## License of the contributions

The module is distributed under the **Apache License 2.0** ([LICENSE](LICENSE)). A contribution is accepted under
the same license and you keep the copyright on what you wrote. There is no CLA: every commit carries a
**sign-off**, the [Developer Certificate of Origin](DCO) 1.1 (`git commit -s`).
