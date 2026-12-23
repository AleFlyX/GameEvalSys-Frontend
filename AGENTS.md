# Repository Guidelines

## Project Structure & Module Organization

This repository is a Vite + Vue 3 frontend for a game/project evaluation system. Main application code lives in `src/`: `pages/` contains route-level views, `components/` shared UI, `composables/` reusable Vue logic, `stores/` Pinia modules, `api/` request wrappers, `domain/` business logic, `router/` route setup, and `assets/` styles/images. Tests are mostly in `src/domain/__tests__/`, with local test helpers under `src/test/`. Static files live in `public/`, mocks in `mock/`, project docs in `docs/`, and deployment examples in `deploy/`. `upload-bff/` is a separate Node/Express upload service with its own `package.json`.

## Build, Test, and Development Commands

- `npm run dev`: start the Vite development server.
- `npm run build`: create a production build in `dist/`.
- `npm run preview`: serve the built app locally.
- `npm run lint`: run ESLint with auto-fix and cache.
- `npm run lint:check`: run ESLint without fixing.
- `npm run test:unit`: run Vitest.
- `npm run quality:check`: run lint baseline, tests, and build.
- `npm run format`: format `src/` with Prettier.
- `cd upload-bff && npm run dev`: run the upload BFF with Node watch mode.

## Coding Style & Naming Conventions

Use UTF-8, LF line endings, two-space indentation, final newlines, and no trailing whitespace. Prettier uses semicolons, double quotes, and a 100-character print width. Vue single-file components should use PascalCase names for reusable components, while composables use `useXxx.js` or `useXxx.ts`. Keep feature-specific config near its page, for example `src/pages/admin/project/config/`.

## Testing Guidelines

Use Vitest for unit and domain tests. Name tests with `.test.js`; integration tests may use `.integration.test.js`, and white-box tests are grouped under `__tests__/whitebox/`. Add focused tests when changing `src/domain/`, permission logic, route conversion, menu processing, or shared utilities. Run `npm run test:unit` before submitting, and prefer `npm run quality:check` for release-ready changes.

## Commit & Pull Request Guidelines

Recent commits use short type prefixes such as `feat:` and `env:` followed by a concise Chinese description, for example `feat:完善中间件`. Keep commits scoped and imperative. Pull requests should include a summary, test results, linked issue or task, and screenshots or screen recordings for visible UI changes.

## Security & Agent-Specific Instructions

Do not commit secrets. Use `.env.template` as the reference for required environment variables and keep local values in `.env.development` or service-specific env files. Do not bulk-delete files or directories. Avoid `del /s`, `rd /s`, `rmdir /s`, `Remove-Item -Recurse`, and `rm -rf`; delete only one explicit file path at a time.
