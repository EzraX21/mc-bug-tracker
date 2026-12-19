# search-and-translation

## ADDED Requirements

### Requirement: Weighted full-text search
The app SHALL provide full-text search over indexed MC issues with field weighting, exact key matching, and a fallback to the official tracker.

#### Scenario: Search matches summary first
- **WHEN** the user searches for a word that appears in both a summary and a comment
- **THEN** results are ranked by BM25 with summary weighted above description and comments

#### Scenario: Exact issue key
- **WHEN** the user searches for `MC-12345`
- **THEN** the app returns that exact issue, using the index when present and the official API otherwise

#### Scenario: Index unavailable
- **WHEN** the search index is empty or the search endpoint fails
- **THEN** the app falls back to the official JQL search and shows a notice

### Requirement: Issue translation
The app SHALL translate issue summaries, descriptions, and comments into the current interface language while keeping the original available.

#### Scenario: Translate a summary in the list
- **WHEN** the user activates the translate button on an issue whose language differs from the interface
- **THEN** the summary is replaced by its translation and the button toggles back to the original

#### Scenario: Translate an issue in detail
- **WHEN** the user activates the translate button on the issue detail page
- **THEN** the summary, description, and comments are translated and a translation badge is shown
- **AND** the button toggles between the translation and the original

#### Scenario: Protected fragments
- **WHEN** the text contains `MC-12345`, a version such as `1.21.4`, or inline code
- **THEN** those fragments are preserved verbatim in the translated output

### Requirement: Translation caching
Translations SHALL be cached so repeated requests do not call the model again.

#### Scenario: Repeat translation
- **WHEN** the same text and language pair is translated twice
- **THEN** the second response comes from the KV cache

### Requirement: Search index synchronization
The search index SHALL be synced from the official API by a scheduled workflow.

#### Scenario: Incremental sync
- **WHEN** the scheduled workflow runs
- **THEN** it fetches recently updated issues and upserts them into D1

#### Scenario: Backfill
- **WHEN** a backfill is requested for a date range
- **THEN** issues are partitioned by month and windows that exceed the API page limit are split recursively

### Requirement: Comment indexing
Comments SHALL be indexed for issues that have not been processed yet, subject to a per-run limit.

#### Scenario: Comment pass
- **WHEN** the sync runs in comments mode
- **THEN** it fetches comments for unprocessed issues, stores their text, and marks them as indexed
