# resume-engine

[![CI](https://github.com/Aalihaidar/resume-engine/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Aalihaidar/resume-engine/actions/workflows/ci.yml)
[![Security](https://github.com/Aalihaidar/resume-engine/actions/workflows/security.yml/badge.svg?branch=main)](https://github.com/Aalihaidar/resume-engine/actions/workflows/security.yml)
[![codecov](https://codecov.io/gh/Aalihaidar/resume-engine/branch/main/graph/badge.svg)](https://codecov.io/gh/Aalihaidar/resume-engine)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/Aalihaidar/resume-engine/badge)](https://scorecard.dev/viewer/?uri=github.com/Aalihaidar/resume-engine)
[![Python 3.14+](https://img.shields.io/badge/python-3.14%2B-3776AB?logo=python&logoColor=white)](pyproject.toml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**Data-driven, ATS-safe resume and cover letter builder.** Write your content
once in YAML (or send it as JSON), get a clean single-column PDF that
applicant-tracking systems can parse — from the command line, a JSON API, or a
web form.

**Live demo:** [resume-engine-sud4.onrender.com](https://resume-engine-sud4.onrender.com)
· **API spec:** [`/openapi.json`](https://resume-engine-sud4.onrender.com/openapi.json)

```mermaid
flowchart LR
    CLI["CLI<br/>resume-build"] --> V
    API["JSON API<br/>POST /api/…/pdf"] --> V
    WEB["Web form<br/>GET /"] --> V
    V["Pydantic<br/>validation"] --> H["Jinja2<br/>HTML"] --> P["WeasyPrint<br/>PDF"]
```

## Features

- **Content separate from design.** Content lives in `data/*.yaml`, layout in
  `src/resume_builder/templates/`. Editing a resume never touches a template,
  so a content change can't break the formatting.
- **One pipeline, three interfaces.** The CLI, the API and the web form all
  call the same render functions and validate against the same models.
- **Validated input.** Pydantic models reject a missing field, a wrong type or
  an unknown key (a typo like `experiance:` is an error, not silently dropped)
  with a clear message — a one-line-per-problem error in the CLI, `422` in the
  API — instead of producing a broken PDF. A cover letter with leftover
  `[PLACEHOLDER]` text is rejected on purpose.
- **Tailor by toggling, not deleting.** Every resume section has a master
  switch and every entry its own `include:` flag; something renders only when
  both are on.
- **ATS-safe by construction.** Single column — no tables, text boxes or
  floats.
- **Hardened public API.** Request-size limit, length limits on every field,
  strict photo validation (type, size, encoding, image signature, pixel
  dimensions), path-containment checks, a cap on concurrent renders, a renderer
  that can only read its own template files, security headers and a closed
  Content-Security-Policy on the web form — each enforced independently. The
  interactive docs pages, which load scripts from a CDN, are off in production.
- **Self-hosted web form.** No CDN scripts, styles or fonts: the page works
  offline and makes no third-party requests.
- **Ready for AI assistants.** `make agent-pack` builds one briefing file
  (rules, workflow, API guide, schemas, templates and your data) that any AI
  chat can use to tailor a resume and cover letter for a job posting. See
  [Use with an AI assistant](#use-with-an-ai-assistant).

## Quick start

The fastest route is the **dev container**, which ships every dependency,
including the Pango/Cairo libraries WeasyPrint needs to draw PDFs.

<details open>
<summary><b>VS Code Dev Container</b> (recommended)</summary>

1. `cp .env.example .env` — Docker Compose refuses to start without it
   (nothing inside needs filling in).
2. Open the folder in VS Code with the **Dev Containers** extension installed.
3. **Dev Containers: Reopen in Container** (`Ctrl/Cmd+Shift+P`).
4. Inside the container:

   ```bash
   make render          # → output/resume.pdf
   make cover-letter    # → output/cover-letter.pdf
   ```

Your SSH agent and `~/.gitconfig` are forwarded, so `git` works as on the
host. `.vscode/tasks.json` exposes the Makefile targets as tasks
(`Ctrl+Shift+B` renders the resume).

**The git hooks switch on by themselves.** On every container start
[`scripts/setup-git-hooks.sh`](scripts/setup-git-hooks.sh) installs the
pre-commit hooks if they are missing, and a small `git` wrapper re-checks that
before each `git commit` (terminal and Source Control alike), putting the hook
back if it was deleted. It never blocks or changes a commit. If you commit from
a terminal *outside* the container, install pre-commit there too
(`uv tool install pre-commit`), because the hook is shared through the mounted
folder and fails when `pre-commit` is not available.

**The web app starts by itself** every time the container starts
([`scripts/start-dev-server.sh`](scripts/start-dev-server.sh)) and opens in
VS Code's built-in Simple Browser on port 8000, with auto-reload on edits under
`src/`. Reopen it any time from the **Ports** tab or at
<http://localhost:8000>; the server's log is `/tmp/resume-engine-dev-server.log`.
Only this dev setup allows the page to be embedded in an editor
(`RESUME_ALLOW_EMBEDDING=1`); the deployed app refuses to be framed. If the PDF
preview stays blank inside Simple Browser, use its *Open in browser* button.

</details>

<details>
<summary><b>Docker Compose</b> (no VS Code)</summary>

```bash
cp .env.example .env
docker compose run --rm app uv run resume-build render
docker compose run --rm app uv run resume-build cover-letter
```

</details>

<details>
<summary><b>Native</b> (Python 3.14+ and <a href="https://docs.astral.sh/uv/">uv</a>)</summary>

Install WeasyPrint's system libraries first — Debian/Ubuntu:
`sudo apt install libpango-1.0-0 libpangocairo-1.0-0 libharfbuzz-subset0`,
macOS: `brew install pango`. On Windows, use the dev container.

```bash
uv sync --group dev
make hooks                   # run the checks (ruff, cspell, ...) on every commit
make render
```

</details>

## Usage

### CLI

```bash
uv run resume-build render                     # data/resume.yaml → output/resume.pdf
uv run resume-build cover-letter               # data/cover-letter.yaml → output/cover-letter.pdf
uv run resume-build render --data my.yaml --out cv.pdf --html cv.html
uv run resume-build --version
```

| Option | Default (`render` / `cover-letter`) | Purpose |
|---|---|---|
| `--data`, `-d` | `data/resume.yaml` / `data/cover-letter.yaml` | Input YAML |
| `--out`, `-o` | `output/resume.pdf` / `output/cover-letter.pdf` | Output PDF |
| `--html` | — | Also save the intermediate HTML for a quick preview |

### Web form

Open `/` on the [live site](https://resume-engine-sud4.onrender.com) or on
`make serve-api` (<http://localhost:8000>). Start from the built-in template,
edit the YAML in the browser (JSON works too — it's valid YAML), and download
the PDF. **Set Photo** handles the image encoding for you.

On the Resume tab, **PDF language** updates the top-level `language` field in the
editor. Use `language: ru` for Russian labels or `language: en` for English
(the default). Write your resume content in your preferred language.

### JSON API

| Route | Method | Body → response |
|---|---|---|
| `/api/resume/pdf` | `POST` | JSON matching `Resume` → `application/pdf` |
| `/api/cover-letter/pdf` | `POST` | JSON matching `CoverLetter` → `application/pdf` |
| `/healthz` | `GET` | Liveness check → `{"status": "ok"}` |
| `/openapi.json` | `GET` | OpenAPI description of the API |
| `/docs` | `GET` | Interactive OpenAPI documentation (local development only: `make serve-api` or the dev container) |

```bash
# Convert the YAML template to JSON (no photo: see below), then render it
uv run python -c "import json, sys, yaml; d = yaml.safe_load(open('data/resume.template.yaml')); d['photo'] = None; json.dump(d, sys.stdout)" > resume.json

curl -fsS -X POST https://resume-engine-sud4.onrender.com/api/resume/pdf \
  -H "Content-Type: application/json" \
  --data-binary @resume.json \
  -o resume.pdf
```

Requests are limited to **8 MB** (`413` above that); an invalid payload —
including an unknown field — returns **`422`** with the validation errors. At
most two PDFs render at once (`RESUME_MAX_CONCURRENT_RENDERS`); further
requests wait briefly and then get `503` with a `Retry-After` header. Over
HTTP a photo must be sent inline as a `data:image/…` URI: filename references
only exist for the CLI. The free-tier instance sleeps when idle, so the first
request after a while can take 30–60 s.

### Use with an AI assistant

`make agent-pack` writes `output/agent-pack.md`: one file that briefs any AI chat
or agent. It holds the rules (truthful, toggle rather than delete, no
placeholders), the workflow, how to get the PDFs from the API or the web form,
the JSON Schemas, the web form's starter templates (the shape it must return)
and your current `data/*.yaml`.

1. Run `make agent-pack` (re-run it whenever your data or the models change).
2. Give the file to the assistant: attach it to a chat, or upload it as a
   knowledge file in a project so every new chat starts with it.
3. Paste a job posting. The assistant tailors the resume, writes the cover
   letter, and either calls the API or, when it has no network access, hands
   you the YAML to paste into the [web form](#web-form).

CI also runs `make agent-pack` on every pull request and push, and attaches the
result to the run as the `agent-pack` artifact (kept 7 days).

The file contains your personal details and the real `photo` is replaced by
`null`. It is gitignored: don't commit or publish it. Use `--resume` to base it
on another resume file, e.g. `uv run python scripts/build_agent_pack.py --resume
data/my-other-resume.yaml`.

## Editing content

| File | Start from | Holds |
|---|---|---|
| `data/resume.yaml` | `data/resume.template.yaml` | `contact`, `summary`, `experience`, `projects`, `education`, `skills`, `certifications`, `languages`, `photo` |
| `data/cover-letter.yaml` | `data/cover-letter.template.yaml` | `applicant_name`, `applicant_contact`, `date`, `recipient`, `role_title`, `salutation`, `body_paragraphs`, `closing` |

- **Visibility (resume):** `sections.<name>` is the master switch for a
  section; each entry (job, project, degree, skill group, certification,
  language) has `include: true|false`. Tailor a resume by toggling — nothing
  needs deleting.
- **Cover letter:** rewritten per application (`role_title`, `recipient`,
  `body_paragraphs`). `sections.date` / `sections.recipient` can be turned off
  when that information isn't known.
- **Phone / email:** `contact.phone` and `contact.email` (`applicant_contact`
  in the cover letter) take a single value or a list of up to two, e.g.
  `phone: ["+49 151 23456789", "+1 415 555 0100"]`. The header puts the
  phone numbers after the location, and the emails at the start of the line
  with LinkedIn and GitHub.
- **Photo:** either a filename inside `src/resume_builder/static/` (CLI only),
  or a `data:image/{png,jpeg,webp};base64,…` URI of at most 3 MB decoded and
  4096 px on the longest side (the only form the API and web form accept — the
  deployed container has no persistent disk). The decoded bytes must really be
  a PNG, JPEG or WebP.
- **Limits:** strings are capped at 200 characters (2,000 for bullets, 5,000
  for the summary and cover-letter paragraphs) and lists at 50 entries (30
  bullets) — far above what a real document needs.
- **Editor support:** `schema/resume.schema.json` and
  `schema/cover_letter.schema.json` (generated from the models) give
  autocomplete and validation for both YAML files in VS Code, and describe the
  JSON the API accepts. Regenerate them with `make schema` after changing
  `models.py`.

## Development

| Command | Does |
|---|---|
| `make render` / `make render-html` | Resume → `output/resume.pdf` (+ HTML preview) |
| `make cover-letter` / `make cover-letter-html` | Cover letter → `output/cover-letter.pdf` (+ HTML preview) |
| `make serve-api` | API + web form on `:8000` with auto-reload and `/docs` |
| `make lint` / `make format` | Ruff lint + format check / auto-fix |
| `make typecheck` | `mypy --strict` |
| `make test` | pytest with coverage (fails below the threshold in `pyproject.toml`) |
| `make fuzz` | 60 s of coverage-guided fuzzing of the models, photo resolver and templates with Atheris (Linux x86-64: use the dev container elsewhere; `FUZZ_SECONDS=600` for longer) |
| `make spell` | cspell over every tracked file |
| `make audit` | `pip-audit` of `uv.lock` (runtime packages fail, dev tooling warns) and `npm audit` of the web form's build tooling (Node 20+) |
| `make schema` | Regenerate `schema/resume.schema.json` and `schema/cover_letter.schema.json` |
| `make agent-pack` | Build `output/agent-pack.md`, the briefing file for AI assistants (gitignored: it holds your data) |
| `make web-assets` | Rebuild the web form's CSS, fonts and vendored js-yaml (Node 20+; only after changing `web/` or the page's classes) |
| `make ci` | lint + typecheck + test + spell — the checks CI runs |
| `make clean` | Remove build output and caches |

Pre-commit hooks run Ruff, cspell and whitespace fixers, and re-render
`output/resume.pdf` whenever `data/resume.yaml` or a template changes.

### CI/CD and security

Every pull request runs lint, type checks, tests on Python 3.14 and
3.15, a minute of fuzzing, spelling, JSON Schema and web-asset drift checks, a dependency audit,
and a Docker build with a smoke test of the production image. CodeQL, zizmor, Trivy and OpenSSF
Scorecard report to the repository's code-scanning tab, and a PR that adds a
High-or-higher CodeQL, Trivy or zizmor alert can't merge. All GitHub Actions
are pinned to commit SHAs and Docker images to digests, kept current by
Dependabot.

Branching is `feature → develop → main`; both long-lived branches are
protected and PR-only, and `main` accepts pull requests from `develop` only.
Details are in [CONTRIBUTING.md](.github/CONTRIBUTING.md).

## Deployment

Hosted on [Render](https://render.com) (free tier) from the
[`render.yaml`](render.yaml) Blueprint, built from `docker/Dockerfile.prod`.
`autoDeployTrigger: checksPass` deploys `main` only after its CI checks pass.
A release is a `develop` → `main` pull request, and the latest `main` is the
supported version.

| | `docker/Dockerfile.dev` | `docker/Dockerfile.prod` |
|---|---|---|
| Used by | Dev container, `docker-compose.yml` | Render, `docker-compose.prod.yml` |
| User | root | non-root (`uid 1000`) |
| Contains | compilers, git, ssh, `gh` | API + web runtime only (no pip, no build tools) |

Run the production image locally:

```bash
docker compose -f docker-compose.prod.yml up --build   # http://localhost:8000
```

## Project layout

```text
.
├── src/resume_builder/
│   ├── models.py          # Pydantic models: Resume, CoverLetter
│   ├── render.py          # YAML/JSON → HTML (Jinja2) → PDF (WeasyPrint)
│   ├── cli.py             # resume-build render | cover-letter | version
│   ├── api.py             # FastAPI app: PDF endpoints + web form
│   ├── middleware.py      # request body-size limit, security headers
│   ├── templates/         # resume / cover letter Jinja2 templates + CSS
│   ├── web_static/        # index.html + assets/ (built CSS, app.js, fonts, starter YAML)
│   └── static/            # photos referenced by filename
├── data/                  # resume.yaml, cover-letter.yaml + *.template.yaml
├── schema/                # resume / cover letter JSON Schemas (generated)
├── tests/                 # pytest suite (API, CLI, middleware, models, rendering, web assets, agent pack)
├── fuzz/                  # Atheris fuzz harness for the untrusted-input code (`make fuzz`)
├── web/                   # Tailwind / font build for the web form (output is committed)
├── scripts/               # schema generator, agent pack builder + guide, dependency audit, dev-container entrypoint and server start
├── docker/                # Dockerfile.dev, Dockerfile.prod
├── .github/               # workflows, Dependabot, rulesets docs, issue/PR templates
├── output/                # generated PDFs
├── render.yaml            # Render Blueprint
├── Makefile
└── pyproject.toml / uv.lock
```

## Contributing

Issues and pull requests are welcome — read
[CONTRIBUTING.md](.github/CONTRIBUTING.md) for the branching model, checks
and commit conventions. Report security issues privately as described in
[SECURITY.md](.github/SECURITY.md), not in a public issue.

## License

The source code is released under the [MIT License](LICENSE).

The personal content in this repository — `data/resume.yaml`,
`data/cover-letter.yaml`, the rendered PDFs in `output/` and the photo in
`src/resume_builder/static/` — belongs to Ali Haidar and is **not** covered
by that license; please don't reuse it. The `*.template.yaml` files are free
to use as a starting point.
