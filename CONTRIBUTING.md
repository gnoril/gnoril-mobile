# Contributing to Gnoril Mobile

Thank you for your interest in contributing to Gnoril Mobile!

## Prerequisites

- **Node.js 22+** (matching CI) and `npm`
- **Expo CLI** (`npx expo`) and either **Expo Go** on a physical device or an Android/iOS simulator

## Branching & Pull Request Workflow

- **`staging`** is the active integration branch. **Please open all pull requests against `staging`**, not `main`.
- **`main`** is the stable release branch. Maintainers periodically merge `staging` into `main` for releases.

### Steps

1. Fork the repository and clone your fork.
2. Create a branch from `staging`:
   ```bash
   git checkout staging
   git pull origin staging
   git checkout -b feat/short-description
   ```
   Use a clear prefix such as `feat/`, `fix/`, `docs/`, `refactor/`, or `ci/`.
3. Make focused, self-contained changes.
4. Run the local checks before pushing:
   ```bash
   npm run typecheck
   npm run lint
   npm test
   ```
5. Commit your changes using [Conventional Commits](https://www.conventionalcommits.org/) (e.g., `fix(reader): restore scroll position after rotation`).
6. Open a pull request targeting **`staging`**, describe what changed and why, and link any related issue (e.g., `Closes #12`).

## Review & CI Requirements

- All PRs must pass the **Typecheck & Build** CI check.
- All review threads must be resolved before merging.

## Releasing Versions, Changelog & Attribution

Follow this exact flow whenever cutting a new release (`vX.Y.Z`):

### 1. Prepare the Release PR (`release/vX.Y.Z` → `staging`)

1. Branch off the latest `staging`:
   ```bash
   git checkout staging
   git pull origin staging
   git checkout -b release/vX.Y.Z
   ```
2. Bump the version in `package.json` (and `app.json` / `app.config.*` once Expo is initialized).
3. Add a new release section at the top of `CHANGELOG.md` following the formatting rules below.
4. Open a PR targeting **`staging`** (`chore(release): bump version to X.Y.Z`) and merge once **Typecheck & Build** passes.

### 2. Promote & Tag (`staging` → `main`)

1. Open a PR from **`staging`** into **`main`** titled `release: vX.Y.Z`.
2. Merge once **Typecheck & Build** passes (**never delete the `staging` branch**).
3. Pull `main`, create an annotated tag, and push it:
   ```bash
   git checkout main
   git pull origin main
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git push origin vX.Y.Z
   git checkout staging
   ```

### 3. Changelog & GitHub Release Notes Format

- Group changes under `## [X.Y.Z] - YYYY-MM-DD` using `### Added`, `### Changed`, `### Fixed`, and `### Performance` as applicable.
- Set the GitHub Release title to the exact tag name (`vX.Y.Z`).
- **Inline contributor attribution (required):**
  - Do **not** include a `### Contributors` section at the bottom of `CHANGELOG.md` entries or GitHub Release notes.
  - Credit the author inline at the end of every bullet using a bare GitHub handle (`@username`), alongside the related issue/PR numbers:
    ```markdown
    ### Added
    - **Offline EPUB Reader**: smooth paged & scrolled reading with persistent progress (#12, #15) — @username

    ### Fixed
    - **Citation Jump**: restore exact passage position after screen rotation (#18) — @username
    ```

### 4. Issues & Milestones

- Create a milestone named `vX.Y.Z — Short Theme` for each release and assign all resolved issues/PRs for that release to it.
- Because feature PRs merge into `staging` first, verify all resolved issues are closed (with a comment linking the PR and release version) and close the `vX.Y.Z` milestone once tagged.

## Reporting Issues

- Search existing issues before opening a new one.
- Include your OS/device (iOS/Android version), app version, steps to reproduce, and any relevant logs or screenshots.

## Security

Please do **not** report security vulnerabilities in public issues. Email `hello@gnoril.com` or use GitHub Security Advisories instead.

## License

By contributing, you agree that your contributions will be licensed under the [LICENSE](LICENSE).
