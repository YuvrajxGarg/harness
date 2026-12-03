<p align="center">
  <img src="./assets/prod/black-macos-1024.png" width="96" height="96" alt="VZN" />
</p>

<h1 align="center">VZN</h1>

<p align="center">Yuvraj's desktop harness for Claude Code.</p>

VZN runs your own signed-in `claude` program on your computer and gives it a fast app you can use on
desktop, in a web browser and on your phone.

## What you get

- **Your crew.** Agents with their own jobs and faces. When work is handed to one, it gets its own
  thread (a separate chat) that you can open and follow.
- **Spaces.** A Space is a main chat that runs the work, plus the threads it opens. The main chat
  hears when a thread finishes, fails or needs you.
- **Cards.** Questions show as choices you can tap. A linked pull request can show as a live card
  with its current state.
- **Artifacts and memory.** Pages, documents and diagrams open beside the chat. Agents suggest
  facts to remember, and you choose whether to save them.
- **History and cost.** Replay everything a thread did, and see cost by thread or by crew member.
- **Coding tools.** Projects, worktrees, diffs, commit, push, pull requests, a terminal, a browser
  preview, scheduled tasks, MCP tools and remote access.

Claude is the only agent turned on at first. Others (Codex, Cursor, OpenCode, Grok, Pi, ACP agents
and more) can be switched on in Settings → Providers.

## Privacy

- **Usage analytics are off** unless you set them up yourself.
- **Your data folder** is `~/.vzn`.
- **Your Claude sign-in.** Chats run through the official `claude` program. On Windows and Linux,
  VZN also reads Claude Code's saved sign-in token to ask Anthropic about usage limit resets, and to
  use a reset when you choose to.

## Download

Get the latest version from [VZN releases](https://github.com/YuvrajxGarg/vzn/releases/latest).
There are builds for Macs with Apple chips and for 64-bit Windows. Your computer may warn you the
first time you open VZN. The [install steps](https://github.com/YuvrajxGarg/vzn#install) show what
to click.

You need [Claude Code](https://claude.com/product/claude-code) installed and signed in
(`claude auth login`).

## Build it yourself

You need Node 26.13.1 and pnpm 12.14.0 (see `engines` and `packageManager` in
[package.json](./package.json)).

```sh
git clone https://github.com/YuvrajxGarg/harness.git
cd harness
pnpm install
pnpm run dev      # starts the server and web app
```

Open the pairing link that `pnpm run dev` prints. It signs your browser in. This dev copy keeps its
data apart from your installed VZN.

To build a desktop app:

```sh
pnpm run dist:desktop:test-dmg   # Mac test app "VZN Test", in release-test/
pnpm run dist:desktop:dmg        # Mac app (unsigned), in release/
pnpm run dist:desktop:win        # Windows installer, in release/ (run on Windows)
```

**Already have VZN installed?** Use the test build. It keeps its own data and is safe to run next to
VZN. The other Mac build has the same app ID as your installed VZN, so do not open or install it
there.

Desktop builds need extra tools such as Rust. See the
[development runbook](./docs/operations/00_development.md#desktop-artifacts).

## Branches and releases

- Daily pull requests go into `dev`.
- A release is a pull request from `dev` into `main`, with the full checks.
- Release builds come only from `main`.

The steps are in [Releasing VZN](./docs/operations/07_vzn-release.md). Before you send a change, read
[CONTRIBUTING.md](./CONTRIBUTING.md).

The previous Tauri version of VZN is kept on the `vzn-tauri-legacy` branch.

## License

MIT, see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
