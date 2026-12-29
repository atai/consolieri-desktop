# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.3] - 2026-12-29

### Other

- CONSOLIERI-28: plan and approve publish setup-node cache fix in Product Creator

- CONSOLIERI-28: disable package-manager-cache in publish setup-node

- CONSOLIERI-28: mark publish setup-node fix implemented in Product Creator

- Merge pull request #21 from atai/fix/publish-setup-node-cache

- Chore: plan Node 24 baseline in Product Creator

- Chore: approve Node 24 baseline plan and narrow release.notes.announce A2 in Product Creator

- Chore: raise Node.js baseline to 24

- CONSOLIERI-NODE24: mark Node 24 baseline implemented in Product Creator

- Merge pull request #22 from atai/chore/node-24-baseline

## [1.2.2] - 2026-12-19

### Features

- Feat(release): generate English AI release notes with soft fallback


### Other

- CONSOLIERI-28: plan AI release announcement change in Product Creator

- CONSOLIERI-28: add goal G6, link release notes feature and approve change

- CONSOLIERI-28: mark implemented in Product Creator

- Merge pull request #20 from atai/feat/ai-release-notes

## [1.2.1] - 2026-12-18

### Bug Fixes

- Fix(ipc): migrate validation code to zod 4 API


### Other

- CONSOLIERI-26 Update dependencies within declared ranges

- Merge pull request #19 from atai/chore/consolieri-26-deps-refresh

- Chore(deps): bump zod from 3.25.76 to 4.6.6

- Merge pull request #13 from atai/dependabot/npm_and_yarn/zod-4.6.6

## [1.2.0] - 2026-12-18

### Other

- Bump electron from 42.10.0 to 42.11.16

- Merge pull request #12 from atai/dependabot/npm_and_yarn/electron-42.11.16

- Chore: adopt Product Creator catalog and CI checks

- Ci: skip pnpm cache setup in Product Creator job

- Chore: populate Product Creator catalog from codebase

- Merge pull request #17 from atai/cursor/adopt-product-creator-f0dd

- Bump vite from 7.3.5 to 7.3.8

- Merge pull request #16 from atai/dependabot/npm_and_yarn/vite-7.3.8

- Bump @modelcontextprotocol/sdk from 1.30.0 to 1.32.0

- Merge pull request #10 from atai/dependabot/npm_and_yarn/modelcontextprotocol/sdk-1.32.0

- Chore(deps): bump ws from 8.21.0 to 8.23.0

- Merge pull request #15 from atai/dependabot/npm_and_yarn/ws-8.23.0

- CONSOLIERI-19: approve Product Creator catalog and plan full VNC terminal change

- CONSOLIERI-19: full VNC graphical terminal with proxy and pane tests

- CONSOLIERI-19: mark change implemented and regenerate spec

- CONSOLIERI-20: plan and approve RDP change in Product Creator

- CONSOLIERI-20: fix RDP/VNC session routing and full RDP pane (GH #14)

- CONSOLIERI-20: mark change implemented and regenerate spec

- PERF-1: plan and approve performance change in Product Creator

- PERF-1: keep plan text ASCII-only

- PERF-1: batch session IPC, stream UTF-8, WebGL lifecycle, coalesce resize

- PERF-1: mark change implemented and regenerate spec

- Merge pull request #18 from atai/feat/vnc-rdp-perf

## [1.1.0] - 2026-10-19

### Bug Fixes

- Fix the release docs build and macOS signing.


### Features

- Add homeDir support for hosts in database and UI

- Add command history management to session handling

- Add session management enhancements and shell history features


### Other

- Enhance desktop app configuration and testing

- Bump electron from 42.5.1 to 42.10.0

- Bump vitest from 3.2.6 to 4.1.11

- Merge dependabot vitest 4.1.11 into the electron bump.

- Align Vitest 4 with its coverage provider so CI can finish.

- Merge pull request #7 from atai/chore/merge-dependabot-oct

- Keep the 1.0.3 notes to the release fix.

- Enhance HostBrowser and related components with host focus management


### Refactoring

- Refactor error handling and improve code formatting in desktop app

- Refactor workspace management to support tabbed layout

- Refactor MosaicToolbarMenu and HostForm for clarity

## [1.0.3] - 2026-10-18

### Bug Fixes

- Fix the release docs build and macOS signing.

## [1.0.2] - 2026-10-18

### Other

- Enhance desktop app configuration and testing

- Bump electron from 42.5.1 to 42.10.0

- Bump vitest from 3.2.6 to 4.1.11

- Merge dependabot vitest 4.1.11 into the electron bump.

- Align Vitest 4 with its coverage provider so CI can finish.


### Refactoring

- Refactor error handling and improve code formatting in desktop app

## [1.0.1] - 2026-09-07

### Features

- Add personal subscription handling for cloud backup


### Other

- Update README and refactor session handling in desktop app

## [1.0.0] - 2026-08-23

### Other

- Update README.md to include link to cloud backend for enhanced features and backups

- Update cloud configuration and enhance CloudSettingsPanel functionality

- Enhance CloudAuthService and cloud configuration handling


### Refactoring

- Refactor Sphinx configuration for documentation build

- Refactor CloudAuthService to enhance OAuth response handling

- Refactor project branding from "Consoleri" to "Consolieri"
