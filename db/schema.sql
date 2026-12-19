DROP TABLE IF EXISTS probe_fts;
DROP TABLE IF EXISTS probe_trigram;
DROP TABLE IF EXISTS probe_w;
DROP TABLE IF EXISTS issues_fts;
DROP TABLE IF EXISTS issues;

CREATE TABLE issues (
  key TEXT PRIMARY KEY,
  summary TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  comments TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  resolution TEXT NOT NULL DEFAULT '',
  confirmation TEXT NOT NULL DEFAULT '',
  issue_type TEXT NOT NULL DEFAULT 'Bug',
  created TEXT NOT NULL DEFAULT '',
  updated TEXT NOT NULL DEFAULT '',
  votes INTEGER NOT NULL DEFAULT 0,
  priority TEXT NOT NULL DEFAULT '',
  priority_rank INTEGER NOT NULL DEFAULT 0,
  labels TEXT NOT NULL DEFAULT '',
  versions TEXT NOT NULL DEFAULT '',
  report_language TEXT NOT NULL DEFAULT '',
  comments_indexed_at TEXT,
  indexed_at TEXT NOT NULL DEFAULT ''
);

CREATE VIRTUAL TABLE issues_fts USING fts5(
  key,
  summary,
  description,
  comments,
  content='issues',
  content_rowid='rowid',
  tokenize='trigram'
);

CREATE TRIGGER issues_ai AFTER INSERT ON issues BEGIN
  INSERT INTO issues_fts(rowid, key, summary, description, comments)
  VALUES (new.rowid, new.key, new.summary, new.description, new.comments);
END;

CREATE TRIGGER issues_ad AFTER DELETE ON issues BEGIN
  INSERT INTO issues_fts(issues_fts, rowid, key, summary, description, comments)
  VALUES ('delete', old.rowid, old.key, old.summary, old.description, old.comments);
END;

CREATE TRIGGER issues_au AFTER UPDATE ON issues BEGIN
  INSERT INTO issues_fts(issues_fts, rowid, key, summary, description, comments)
  VALUES ('delete', old.rowid, old.key, old.summary, old.description, old.comments);
  INSERT INTO issues_fts(rowid, key, summary, description, comments)
  VALUES (new.rowid, new.key, new.summary, new.description, new.comments);
END;

CREATE TABLE sync_state (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
