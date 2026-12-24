use rusqlite::{Connection, Result as SqliteResult, Transaction, TransactionBehavior};
use std::sync::Mutex;

pub struct Database {
    pub conn: Mutex<Connection>,
}

impl Database {
    pub fn new(db_path: &str) -> SqliteResult<Self> {
        let conn = Connection::open(db_path)?;
        let db = Database {
            conn: Mutex::new(conn),
        };
        db.initialize()?;
        Ok(db)
    }

    fn initialize(&self) -> SqliteResult<()> {
        let conn = self.conn.lock().unwrap();
        // Enable WAL mode for better concurrent performance
        conn.execute_batch("PRAGMA journal_mode=WAL;")?;
        conn.execute_batch("PRAGMA foreign_keys=ON;")?;
        // What is deleted is written over, or its words stay in the file.
        conn.execute_batch("PRAGMA secure_delete=ON;")?;
        self.run_migrations(&conn)?;
        Ok(())
    }

    fn run_migrations(&self, conn: &Connection) -> SqliteResult<()> {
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
const STEPS: [&str; 21] = [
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
];

/// One step, whole or not at all. Before 0.1.2 a step was many small writes: a
/// first start that was cut off left half a step, and no later start got past it.
fn step(conn: &Connection, n: i64, sql: &str) -> SqliteResult<()> {
    // It takes the right to write first, so a second Anukri that starts at the
    // same moment waits here, and then sees that the step is done.
    let all = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let at: i64 = all.query_row("SELECT COALESCE(MAX(version), 0) FROM schema_version", [], |r| r.get(0))?;
    if at >= n {
        return Ok(());
    }
    all.execute_batch(&what_is_left(&all, sql))?;
    all.execute("INSERT INTO schema_version (version, applied_at) VALUES (?1, datetime('now'))", [n])?;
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
                let db = Database { conn: Mutex::new(conn) };
                db.initialize().unwrap_or_else(|e| panic!("step {} cut after {}: {}", i + 1, keep, e));
                assert!(shape(&db) == whole, "step {} cut after {}", i + 1, keep);
                cuts += 1;
            }
        }
        assert!(cuts > 60, "only {} cuts were tried", cuts);
    }
}
