# Help to build Anukri

Thank you for looking at this page.
You do not have to write code to help: trying Anukri on your computer and telling us what happened is worth just as much.

## Ways to help

- **Try it.** Go through the list for a new computer in [TESTCASES.md](TESTCASES.md), and tell us how it went with the form "I tried it on my computer".
- **Report a mistake.** Use the form "Something is wrong".
- **Share an idea.** Use the form "I have an idea", before you write code for it.
- **Fix something.** Look for the label `good first issue`, or take an open task from [the plan](docs/plan.md). Say in the issue that you are on it.

For a security problem, please read [SECURITY.md](SECURITY.md) and do not open a public issue.

Please be kind to each other: the [code of conduct](CODE_OF_CONDUCT.md) holds everywhere in this project.

## How decisions are made

Anukri has one maintainer, [@keiken-shin](https://github.com/keiken-shin).
Everybody can suggest a change. Only the maintainer accepts changes and [makes releases](docs/releasing.md).
Sometimes the answer is no, also to good work, because it does not fit. That is why we ask you to talk about a bigger idea first.

## What fits Anukri

Anukri is a calm home for private documents, for people who are not technical.

- **Nothing leaves the computer unless the person asks for it.** No telemetry, no accounts, and nothing that sends data in the background.
- **Every claim can be checked.** An answer from documents shows where it came from.
- **It stays simple.** One good way is better than five settings.
- **It stays free.**

What we left out on purpose, and why, is at the end of [the plan](docs/plan.md).

## Build it

You need Windows, [Node.js](https://nodejs.org) 24 or newer, [Rust](https://rustup.rs) with the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/), and Git. The app gets a model by itself, or it uses a model server such as [Ollama](https://ollama.com).

```bash
git clone https://github.com/keiken-shin/anukri.git
cd anukri
npm ci
npm run tauri
```

**Do you use Anukri yourself?** Then set `ANUKRI_DATA_DIR` to an empty folder first, so that your work on the code never touches your own chats.

[How Anukri works](docs/how-it-works.md) shows the parts and the rules that hold.

## Test it

```bash
npm run build          # checks the types and builds the screen
npm run check          # small checks of the screen code
cd src-tauri
cargo test --lib       # all tests of the core
```

GitHub runs the same tests for each pull request.
What makes a good test is in [TESTCASES.md](TESTCASES.md).

## Send a change

1. Fork the repository, and make a branch.
2. Keep it to one thing. Two fixes are two pull requests.
3. If you fix a mistake, add a test that fails without your fix.
4. If people can see the change, add a picture from before and after.
5. Name each commit like this: `<type>(<scope>): <subject>`, for example `fix(docs): read a PDF with an empty page`. The types are `feat`, `fix`, `docs`, `test`, `refactor` and `chore`.
6. Do not edit `CHANGELOG.md` or `THIRD-PARTY-LICENSES.txt` by hand. Tools make them.
7. Icons come only from `src/components/icons`. How to draw one is in [the icon guide](docs/design/icons.md).

**Do you use AI to write code?** That is fine. But read it, understand it and test it before you send it, and answer questions about it in your own words.

## License

Anukri has the [Apache License 2.0](LICENSE).
What you send is under the same license, as section 5 of it says.
The name Anukri and the cat are not part of the license.
