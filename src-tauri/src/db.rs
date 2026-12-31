use rusqlite::{Connection, Result as SqliteResult, Transaction, TransactionBehavior};
use std::sync::Mutex;

pub struct Database {
    pub conn: Mutex<Connection>,
}

impl Database {
    pub fn new(db_path: &str) -> SqliteResult<Self> {
        let conn = Connection::open(db_path)?;
        Self::prepare(&conn)?;
        Ok(Database { conn: Mutex::new(conn) })
    }

    /// Everything an open database needs, also an empty one.
    pub fn prepare(conn: &Connection) -> SqliteResult<()> {
        // Enable WAL mode for better concurrent performance
        conn.execute_batch("PRAGMA journal_mode=WAL;")?;
        conn.execute_batch("PRAGMA foreign_keys=ON;")?;
        // What is deleted is written over, or its words stay in the file.
        conn.execute_batch("PRAGMA secure_delete=ON;")?;
        Self::run_migrations(conn)?;
        Ok(())
    }

    fn run_migrations(conn: &Connection) -> SqliteResult<()> {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS schema_version (
                version INTEGER PRIMARY KEY,
                applied_at TEXT NOT NULL
            );",
        )?;
        for (n, sql) in (1..).zip(STEPS) {
            step(conn, n, sql)?;
        }
        Ok(())
    }
}

/// How the database grows, in this order. Only add to the end.
const STEPS: [&str; 22] = [
    include_str!("../migrations/001_initial.sql"),
    include_str!("../migrations/002_projects.sql"),
    include_str!("../migrations/003_message_parent.sql"),
    include_str!("../migrations/004_personas.sql"),
    include_str!("../migrations/005_object_store.sql"),
    include_str!("../migrations/006_project_file_inclusion.sql"),
    include_str!("../migrations/007_project_file_summary.sql"),
    include_str!("../migrations/008_graph_category_migration.sql"),
    include_str!("../migrations/009_tool_calls.sql"),
    include_str!("../migrations/010_runs.sql"),
    include_str!("../migrations/011_context.sql"),
    include_str!("../migrations/012_documents.sql"),
    include_str!("../migrations/013_folders_and_sources.sql"),
    include_str!("../migrations/014_persona_avatar.sql"),
    include_str!("../migrations/015_message_run.sql"),
    include_str!("../migrations/016_tasks.sql"),
    include_str!("../migrations/017_drafts.sql"),
    include_str!("../migrations/018_chat_tools.sql"),
    include_str!("../migrations/019_workspaces.sql"),
    include_str!("../migrations/020_archive.sql"),
    include_str!("../migrations/021_incognito.sql"),
    include_str!("../migrations/022_work_notes.sql"),
];

/// Verdant had a branch (`feat/workspace-rag-kg`) whose steps 10 and 11 were
/// other ones. Its databases say "11", but have nothing of ours from these two.
/// What that branch added stays: it is in nobody's way.
const OTHER_BRANCH: [i64; 2] = [10, 11];

/// The database has none of the tables that step `n` makes.
fn lacks(conn: &Connection, n: i64) -> SqliteResult<bool> {
    let table = if n == 10 { "runs" } else { "memory_blocks" };
    Ok(!conn.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1")?.exists([table])?)
}

/// One step, whole or not at all. Before 0.1.2 a step was many small writes: a
/// first start that was cut off left half a step, and no later start got past it.
fn step(conn: &Connection, n: i64, sql: &str) -> SqliteResult<()> {
    // It takes the right to write first, so a second Anukri that starts at the
    // same moment waits here, and then sees that the step is done.
    let all = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let at: i64 = all.query_row("SELECT COALESCE(MAX(version), 0) FROM schema_version", [], |r| r.get(0))?;
    if at >= n && !(OTHER_BRANCH.contains(&n) && lacks(&all, n)?) {
        return Ok(());
    }
    all.execute_batch(&what_is_left(&all, sql))?;
    all.execute("INSERT OR IGNORE INTO schema_version (version, applied_at) VALUES (?1, datetime('now'))", [n])?;
    all.commit()
}

/// A step without the columns that half a step left behind. Everything else in
/// the steps can run twice: "IF NOT EXISTS", "OR IGNORE", or an update.
fn what_is_left(conn: &Connection, sql: &str) -> String {
    let there = |line: &str| {
        let Some((table, rest)) = line.trim_start().strip_prefix("ALTER TABLE ").and_then(|l| l.split_once(" ADD COLUMN ")) else { return false };
        let column = rest.split_whitespace().next().unwrap_or_default();
        conn.prepare("SELECT 1 FROM pragma_table_info(?1) WHERE name = ?2").and_then(|mut s| s.exists([table, column])).unwrap_or(false)
    };
    sql.lines().filter(|l| !there(l)).collect::<Vec<_>>().join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::fallible_iterator::FallibleIterator;

    fn shape(db: &Database) -> Vec<String> {
        let conn = db.conn.lock().unwrap();
        let mut s = conn.prepare("SELECT name || ': ' || COALESCE(sql, '') FROM sqlite_master ORDER BY name").unwrap();
        let rows = s.query_map([], |r| r.get::<_, String>(0)).unwrap();
        // Without the spaces: the same table can be written in two ways.
        rows.map(|r| r.unwrap().split_whitespace().collect()).collect()
    }

    /// A database from the other branch, as it was, and as 0.1.0 to 0.1.2 left
    /// it: steps 12 to 17 done, and half of step 18.
    #[test]
    fn a_database_of_the_other_branch_gets_what_it_lacks() {
        for stuck in [false, true] {
            let conn = Connection::open_in_memory().unwrap();
            conn.execute_batch("CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);").unwrap();
            for (n, sql) in (1..).zip(&STEPS[..9]) {
                step(&conn, n, sql).unwrap();
            }
            conn.execute_batch(
                "ALTER TABLE projects ADD COLUMN folder_path TEXT;
                 INSERT INTO schema_version VALUES (10, ''), (11, '');
                 INSERT INTO sessions (id, title, created_at, updated_at) VALUES ('s', 'Soup for ten', '', '');",
            )
            .unwrap();
            if stuck {
                for (i, sql) in STEPS[11..17].iter().enumerate() {
                    conn.execute_batch(sql).unwrap();
                    conn.execute("INSERT INTO schema_version VALUES (?1, '')", [i as i64 + 12]).unwrap();
                }
                conn.execute_batch("ALTER TABLE sessions ADD COLUMN tools TEXT;").unwrap();
            }
            Database::prepare(&conn).unwrap();
            Database::prepare(&conn).unwrap();
            let db = Database { conn: Mutex::new(conn) };
            let names = |db: &Database| -> Vec<String> { shape(db).iter().map(|s| s.split(':').next().unwrap().into()).collect() };
            assert_eq!(names(&db), names(&Database::new(":memory:").unwrap()));
            let conn = db.conn.lock().unwrap();
            conn.execute("INSERT INTO runs (id, session_id, model_id, status, step_cap, started_at, learned) VALUES ('r', 's', 'm', 'done', 1, '', '')", []).unwrap();
            let title: String = conn.query_row("SELECT title FROM sessions WHERE id = 's'", [], |r| r.get(0)).unwrap();
            assert_eq!(title, "Soup for ten");
        }
    }

    /// The start is cut off after each single statement of each step, the way
    /// 0.1.0 wrote them. The next start must repair it, with nothing missing.
    #[test]
    fn a_start_that_was_cut_off_is_repaired() {
        let whole = shape(&Database::new(":memory:").unwrap());
        let mut cuts = 0;
        for (i, sql) in STEPS.iter().enumerate() {
            for keep in 1.. {
                let conn = Connection::open_in_memory().unwrap();
                conn.execute_batch("CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);").unwrap();
                for (n, before) in (1..).zip(&STEPS[..i]) {
                    step(&conn, n, before).unwrap();
                }
                let mut batch = rusqlite::Batch::new(&conn, sql);
                let mut ran = 0;
                while let Some(mut one) = if ran < keep { batch.next().unwrap() } else { None } {
                    let mut rows = one.raw_query();
                    while rows.next().unwrap().is_some() {}
                    ran += 1;
                }
                if ran < keep {
                    break;
                }
                Database::prepare(&conn).unwrap_or_else(|e| panic!("step {} cut after {}: {}", i + 1, keep, e));
                let db = Database { conn: Mutex::new(conn) };
                assert!(shape(&db) == whole, "step {} cut after {}", i + 1, keep);
                cuts += 1;
            }
        }
        assert!(cuts > 60, "only {} cuts were tried", cuts);
    }
}
