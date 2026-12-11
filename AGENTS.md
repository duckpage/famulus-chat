# Agent instructions

This repository is `@duckpage/famulus-chat`, the chat between the agent and its owner (Telegram, Nextcloud Talk): a module of
[Famulus](https://github.com/duckpage/famulus). The rules of the core's
[AGENTS.md](https://github.com/duckpage/famulus/blob/main/AGENTS.md) apply here too: English everywhere, issue →
branch → pull request (`Closes #NN`), never merge or push to `main`, signed-off commits (`git commit -s`) with no
agent attribution, short comments that say why, the same labels.

## Layout

```
src/             TypeScript sources
docs/            the documentation, one page per topic
views/           the Chat tab of /config
.github/         the release workflow (npm, on a published release)
```

`@duckpage/famulus` is a peer dependency: at runtime the module always gets the running core, and it never imports
another module (use `ctx.modules.get(name)` and `dependsOn`).

## Documentation

The README is the landing page: what the module does, the install (`npx famulus add`), the config section in short,
a table of `docs/`. Everything else goes in `docs/`; a change that changes behaviour updates its page in the same
pull request.

## Checks

`npm install && npm run build` (TypeScript strict), then load the module from a core build (`modules:` in the
config, or a project's `famulus.modules`) and check that it starts. See [docs/development.md](docs/development.md).

## Local by design

The module opens no connection the user did not configure, and downloads nothing at runtime.
