# QA agents kit

Four Claude Code agents that take a site from requirements to a classified, traceable
Playwright test run: Requirements Analyst → (your answers) → Test Designer → Test Runner →
Test Analyst. Drop this folder into any project; it tests the project it sits in.

## Install into a project

From your project's folder:

```bash
git clone --depth 1 https://github.com/Shockwawe10/Agent_System.git qa-agents
rm -rf qa-agents/.git          # Windows PowerShell: Remove-Item -Recurse -Force qa-agents\.git
cd qa-agents
npm install
npx playwright install chromium
claude
> /qa-run
```

```
my-site/                 ← your project (Shopify theme, Next/Vite/… app, static site)
└── qa-agents/           ← this kit
```

Removing the kit's `.git` makes it an ordinary folder of your project: the tests the agents
write for your project (`qa-agents/tests/`) are committed with your project, not pushed back
into the kit's repository. `qa-agents/runs/` and `qa-agents/node_modules/` stay out of git.

**Updating** the kit later: `npm run update-kit` (inside `qa-agents/`). It fetches the latest
kit from the repository and replaces only the kit's own files; your `qa.config.json`,
`requirements/`, tests and runs are never touched. Then run `npm install`.

That's it. On the first `/qa-run` the kit inspects the parent folder and sets itself up:

| Your project | How it's tested |
|---|---|
| Shopify theme (`shopify.theme.toml` with a store) | `shopify theme dev --store <store>`, so your local theme files, on http://127.0.0.1:9292 |
| `package.json` with a `dev` / `start` script | that script, on the framework's port (Next, Vite, Nuxt, Astro, SvelteKit, Angular, Gatsby, CRA, …) or the port in the script |
| Django (`manage.py`) | `python manage.py runserver 8000` |
| Plain HTML (`index.html`, `public/index.html`, …) | the kit's own static server on port 4410 |
| A site that's already deployed | `node pipeline/setup.mjs --url https://your-site.example` |

It also collects requirement documents: everything in `qa-agents/requirements/`, then your
project's `README.md`, `docs/`, `specs/`, `features/*.feature` and files named like
requirements or user stories. **Write down what the site should do** (a page of bullet
points is enough) and put it in `qa-agents/requirements/`. The agents test against
requirements, not guesses; with no documents the Requirements Analyst can only ask
questions.

The result is saved in `qa.config.json` as the target `app`. Re-detect any time with
`node pipeline/setup.mjs` (`--port 5174`, `--url …` and `--dry-run` are available), or edit
the file. The kit never changes anything in your project except through the start command.

## Where requirements come from

| Source | Examples | Can define a test's expected result? |
|---|---|---|
| Your documents | `requirements/`, README, `docs/`, Jira, Figma | Yes |
| Baseline standards | `agents/1-requirements-analyst/baseline-requirements.md`: no broken links or server errors, no console errors, WCAG 2.1 AA, form validation, mobile layout, consistent prices in shops | Yes; they apply to any site |
| The site's own pages | shipping, returns and refund policies, FAQ, banners, product text (saved while exploring) | Only after you confirm it |
| The project's code | routes, limits, validation rules, test IDs, often-changed files | Only after you confirm it |
| What the site does | pages, forms, network calls seen while exploring | Only after you confirm it |

Code and the live site show what the product does or claims, not what it should do: a bug
looks exactly like a rule. So the agents use them to find what to test, what to ask and where
the risk is. Any rule found only there comes to you at the gate as a confirmation question
("The shipping page says 'Free shipping on orders over $50'. Is that the rule?"). The validator
rejects a test plan built on such a rule until you have answered. Pages that contradict each
other (the FAQ says 30-day returns, the refund policy says 14) become contradictions at the gate.

Who reads code: the Requirements Analyst (to find features and questions), the Test Runner
(for stable locators) and the Test Analyst (to point at a likely cause in bug reports). The
Test Designer, who writes the expected results, cannot. Nobody reads `.env` files, keys or
credentials. To keep agents out of your code entirely: `node pipeline/setup.mjs --no-code`.

## Link-only: test a site without its code

Put the kit in its own empty folder and give it the address:

```bash
mkdir my-store-qa && cd my-store-qa       # unzip the kit here as qa-agents/
cd qa-agents && npm install && npx playwright install chromium
node pipeline/setup.mjs --url https://some-store.com
claude
> /qa-run
```

With no project around the kit, nothing outside it is read: documents come only from
`qa-agents/requirements/`, plus the baseline and the site's own pages. Expect more questions
at the gate. Only test sites you own or are allowed to test, and keep checkout tests away
from stores that take real orders.

## A run

- `/qa-run` starts a run. The **dashboard opens in your browser** at http://localhost:4900
  and follows the run live: each agent's state and current action, test progress, the
  questions at the gate, results. It stops by itself after two idle hours; `npm run dashboard`
  starts it by hand. Set `QA_DASHBOARD=off` or `QA_DASHBOARD_OPEN=0` to change that.
- After stage 1 the run **stops for your answers** to the blocking questions. Answer in
  Claude Code, or later with `/qa-run --resume <run-id> Q-001: …; Q-002: …`.
- Output: `runs/<run>/summary.md`, bug reports in `runs/<run>/4-analysis/bugs/`, and Playwright
  specs in `tests/`. Commit `tests/`; run them any time with `npx playwright test`, no agents
  needed. `runs/` is git-ignored.

## Shopify notes

- **Storefront password**: set `QA_STOREFRONT_PASSWORD` before starting Claude Code; the kit
  enters it on the password page for exploration and for every test.
- **Payments**: switch on test mode (Bogus Gateway or Shopify Payments test mode) before any
  checkout test. Never point checkout tests at a store taking real orders.
- **Bot protection** on checkout, login or contact forms may block automated tests. The analyst
  then classifies those failures as environment problems, and those steps need a manual check.
- If you use Shopify's GitHub integration or `shopify theme push`, add `qa-agents/` to your
  `.shopifyignore`.

## Models

| Part | Model | Effort |
|---|---|---|
| Requirements Analyst | Opus 5.5 | medium |
| Test Designer, Test Runner, Test Analyst | Sonnet | medium |
| Orchestrator (`/qa-run`) | Haiku | default |

Change them in the `model` / `effort` lines at the top of `.claude/agents/*.md` and
`.claude/commands/qa-run.md`. Don't set `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` or
`CLAUDE_CODE_EFFORT_LEVEL`; they override every file.

## What is enforced (not just asked)

Hooks in `.claude/hooks/` and the state machine in `pipeline/state.mjs` make these hold even if
an agent ignores its instructions: stages run in order and each handoff must validate against
its contract (the schema in each agent's folder); the gate accepts only answers you typed; at most 2 retries per stage;
each agent can use only its own tools, commands and files; the Test Runner reports facts built
from the raw reporter output and can't edit specs after the suite ran; the Test Analyst works
from raw reports and traces. `npm run test:validator` runs the tests for all of this.

## Windows

Everything runs on Windows, macOS and Linux. Hooks call `node` directly (no shell needed), and
Git Bash is not required.

## Layout

```
qa-agents/
├── README.md
├── qa.config.json        the one file you edit: what to test and where its requirements are
├── requirements/         YOUR INPUT: requirement documents (optional but recommended)
├── tests/                OUTPUT YOU KEEP: the Playwright suite (commit it)
│   ├── specs/  pages/  data/  support/
├── runs/                 OUTPUT OF EACH RUN (git-ignored), see runs/README.md
│   └── <run>/
│       ├── summary.md        start here
│       ├── 1-requirements/   gate/   2-design/   3-run/   4-analysis/   pipeline/
├── agents/               each agent's contract (schema) and its own tools, one folder each
│   ├── 1-requirements-analyst/
│   ├── 2-test-designer/
│   ├── 3-test-runner/
│   └── 4-test-analyst/
├── pipeline/             what ties them together: state machine, validator, setup, tests
├── dashboard/            the live run monitor (server + ui/)
└── .claude/              required by Claude Code: agent instructions, /qa-run, hooks, settings
```

Each `agents/<n>-<name>/` folder has a README saying what that agent does, its model, its
tools, what it reads and where it writes. Its instructions live in
`.claude/agents/<name>.md`, because Claude Code only looks for agents there.
