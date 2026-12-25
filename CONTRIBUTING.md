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

## Reporting Issues

- Search existing issues before opening a new one.
- Include your OS/device (iOS/Android version), app version, steps to reproduce, and any relevant logs or screenshots.

## Security

Please do **not** report security vulnerabilities in public issues. Email `hello@gnoril.com` or use GitHub Security Advisories instead.

## License

By contributing, you agree that your contributions will be licensed under the [LICENSE](LICENSE).
