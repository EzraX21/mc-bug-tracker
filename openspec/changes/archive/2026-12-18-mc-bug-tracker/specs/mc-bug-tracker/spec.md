# mc-bug-tracker

## ADDED Requirements

### Requirement: Live Java issue browsing
The app SHALL fetch Minecraft: Java Edition issues live from Mojang's official API and render the issue key, summary, status, resolution, creation date, and an estimated report-language badge.

#### Scenario: Load the default issue list
- **WHEN** the user opens the issue view
- **THEN** the app requests `project = MC` from `bugs.mojang.com` and renders the first page of issues
- **AND** no issue data is stored in a local cache

#### Scenario: Search and filter
- **WHEN** the user enters a keyword or selects a status or resolution filter
- **THEN** the app builds a JQL query and reloads the first page of results

### Requirement: Issue detail
The app SHALL open an issue by its key and show its description, metadata, linked issues, attachments, and comments.

#### Scenario: Open an issue from the list
- **WHEN** the user selects an issue row
- **THEN** the app navigates to `#/issue/<key>`
- **AND** renders the issue description, metadata, comments, links, and attachments

#### Scenario: Deep link to an issue
- **WHEN** the user loads `#/issue/MC-1` directly
- **THEN** the app fetches and renders that issue

### Requirement: Statistics dashboard
The app SHALL show live aggregate statistics for the `MC` project: total issue IDs, real bugs, fixed bugs, fix rate, excluded noise, and breakdown charts.

#### Scenario: Calculate real bugs
- **WHEN** the statistics data is loaded
- **THEN** real bugs are the sum of issues with resolution `Fixed` or `Unresolved`
- **AND** issues with resolution `Duplicate`, `Invalid`, `Incomplete`, `Works As Intended`, `Won't Fix`, `Awaiting Response`, or `Cannot Reproduce` are excluded as noise

#### Scenario: Show data sources
- **WHEN** the statistics view is displayed
- **THEN** the page states that issue data comes from `bugs.mojang.com` and aggregate counts come from `mojira.dev`
- **AND** the page states that data is fetched live with no local cache

### Requirement: Localization
The interface SHALL support Simplified Chinese, English, Japanese, German, and French, auto-detected from the browser language with a manual override.

#### Scenario: Auto-detect the browser language
- **WHEN** the browser language is one of the supported languages
- **THEN** the interface uses that language on first load

#### Scenario: Switch language
- **WHEN** the user selects another language in the header
- **THEN** the interface re-renders in that language
- **AND** issue content remains in its original language

### Requirement: Cloudflare deployment
The project SHALL be deployed from GitHub through Cloudflare Pages, with aggregate counts served by a Pages Function on the Workers runtime.

#### Scenario: Push to main
- **WHEN** a commit is pushed to `main`
- **THEN** Cloudflare Pages automatically creates a production deployment
- **AND** `GET /api/stats` returns JSON containing the total and breakdown counts
