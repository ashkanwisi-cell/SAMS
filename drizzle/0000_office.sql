CREATE TABLE office(id INTEGER PRIMARY KEY CHECK(id=1), value TEXT, revision INTEGER NOT NULL DEFAULT 0, lease TEXT, lease_until INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
INSERT INTO office(id) VALUES(1);
--> statement-breakpoint
CREATE TABLE sessions(id TEXT PRIMARY KEY, expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE attempts(id TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL);
