use rusqlite::params;
use serde::{Deserialize, Serialize};
use tauri::State;
use crate::db::Database;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub instructions: Option<String>,
    pub color: Option<String>,
    pub persona_id: Option<String>,
    /// The folder on disk this project works in. The file tools are confined
    /// to it, and when it is empty they are not offered at all.
    pub workspace_root: Option<String>,
    pub is_pinned: bool,
    /// Keeps its memory and its graph to itself (T8.2).
    pub isolated: bool,
    /// Put away: out of the side bar and the lists (T8.10).
    pub archived: bool,
    pub last_opened_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CreateProjectInput {
    pub name: Option<String>,
    pub description: Option<String>,
    pub instructions: Option<String>,
    pub color: Option<String>,
    pub persona_id: Option<String>,
    #[serde(default)]
    pub isolated: bool,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct UpdateProjectInput {
    pub name: Option<String>,
    pub description: Option<String>,
    pub instructions: Option<String>,
    pub color: Option<String>,
    pub persona_id: Option<String>,
    pub workspace_root: Option<String>,
    pub is_pinned: Option<bool>,
    pub isolated: Option<bool>,
    pub archived: Option<bool>,
}

const PROJECT_COLS: &str = "id, name, description, instructions, color, persona_id, workspace_root, is_pinned, last_opened_at, created_at, updated_at, isolated, archived";

fn map_project(row: &rusqlite::Row) -> rusqlite::Result<Project> {
    Ok(Project {
        id: row.get(0)?,
        name: row.get(1)?,
        description: row.get(2)?,
        instructions: row.get(3)?,
        color: row.get(4)?,
        persona_id: row.get(5)?,
        workspace_root: row.get(6)?,
        is_pinned: row.get::<_, i32>(7)? != 0,
        last_opened_at: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
        isolated: row.get::<_, i32>(11)? != 0,
        archived: row.get::<_, i32>(12)? != 0,
    })
}

#[tauri::command]
pub async fn get_projects(db: State<'_, Database>) -> Result<Vec<Project>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let sql = format!(
        "SELECT {PROJECT_COLS} FROM projects
         ORDER BY is_pinned DESC, COALESCE(last_opened_at, updated_at) DESC"
    );
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let projects = stmt.query_map([], map_project).map_err(|e| e.to_string())?;
    projects.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_project(id: String, db: State<'_, Database>) -> Result<Option<Project>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let sql = format!("SELECT {PROJECT_COLS} FROM projects WHERE id = ?1");
    match conn.query_row(&sql, params![id], map_project) {
        Ok(p) => Ok(Some(p)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub async fn create_project(input: CreateProjectInput, db: State<'_, Database>) -> Result<Project, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let id = uuid::Uuid::new_v4().to_string();
    let now = crate::core::now_rfc3339();
    let name = input.name.unwrap_or_else(|| "Untitled workspace".to_string());

    conn.execute(
        "INSERT INTO projects (id, name, description, instructions, color, persona_id, is_pinned, last_opened_at, created_at, updated_at, isolated)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?8, ?9, ?10)",
        params![id, name, input.description, input.instructions, input.color, input.persona_id, now, now, now, input.isolated as i32],
    ).map_err(|e| e.to_string())?;

    Ok(Project {
        id,
        name,
        description: input.description,
        instructions: input.instructions,
        color: input.color,
        persona_id: input.persona_id,
        workspace_root: None,
        is_pinned: false,
        isolated: input.isolated,
        archived: false,
        last_opened_at: Some(now.clone()),
        created_at: now.clone(),
        updated_at: now,
    })
}

#[tauri::command]
pub async fn update_project(id: String, input: UpdateProjectInput, db: State<'_, Database>) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = crate::core::now_rfc3339();

    if let Some(name) = input.name {
        conn.execute("UPDATE projects SET name = ?1, updated_at = ?2 WHERE id = ?3",
            params![name, now, id]).map_err(|e| e.to_string())?;
    }
    if let Some(description) = input.description {
        conn.execute("UPDATE projects SET description = ?1, updated_at = ?2 WHERE id = ?3",
            params![description, now, id]).map_err(|e| e.to_string())?;
    }
    if let Some(instructions) = input.instructions {
        conn.execute("UPDATE projects SET instructions = ?1, updated_at = ?2 WHERE id = ?3",
            params![instructions, now, id]).map_err(|e| e.to_string())?;
    }
    if let Some(color) = input.color {
        conn.execute("UPDATE projects SET color = ?1, updated_at = ?2 WHERE id = ?3",
            params![color, now, id]).map_err(|e| e.to_string())?;
    }
    if let Some(persona_id) = input.persona_id {
        // Allow unsetting persona_id by passing an empty string
        let val = if persona_id.is_empty() { None } else { Some(persona_id) };
        conn.execute("UPDATE projects SET persona_id = ?1, updated_at = ?2 WHERE id = ?3",
            params![val, now, id]).map_err(|e| e.to_string())?;
    }
    if let Some(root) = input.workspace_root {
        // An empty string clears the folder, which also takes the file tools
        // away from this project's chats.
        let val = if root.trim().is_empty() { None } else { Some(root) };
        conn.execute("UPDATE projects SET workspace_root = ?1, updated_at = ?2 WHERE id = ?3",
            params![val, now, id]).map_err(|e| e.to_string())?;
    }
    if let Some(is_pinned) = input.is_pinned {
        conn.execute("UPDATE projects SET is_pinned = ?1, updated_at = ?2 WHERE id = ?3",
            params![is_pinned as i32, now, id]).map_err(|e| e.to_string())?;
    }
    if let Some(archived) = input.archived {
        conn.execute("UPDATE projects SET archived = ?1 WHERE id = ?2", params![archived as i32, id]).map_err(|e| e.to_string())?;
    }
    if let Some(isolated) = input.isolated {
        conn.execute("UPDATE projects SET isolated = ?1, updated_at = ?2 WHERE id = ?3",
            params![isolated as i32, now, id]).map_err(|e| e.to_string())?;
    }
    Ok(())
}

// Stamp last_opened_at so the project surfaces in "recents".
#[tauri::command]
pub async fn touch_project(id: String, db: State<'_, Database>) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = crate::core::now_rfc3339();
    conn.execute("UPDATE projects SET last_opened_at = ?1 WHERE id = ?2", params![now, id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn delete_project(id: String, db: State<'_, Database>) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    // Detach sessions (keep them as loose chats) before removing the project.
    conn.execute("UPDATE sessions SET project_id = NULL WHERE project_id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    // A project's memory blocks are scoped by its id, not tied by a foreign
    // key (the global scope is ''), so they would outlive it unseen.
    conn.execute("DELETE FROM memory_blocks WHERE scope = ?1", params![id])
        .map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM memory_block_history WHERE scope = ?1", params![id])
        .map_err(|e| e.to_string())?;
    // Its part of the graph. What an isolated workspace held must not come out
    // because the workspace is gone; a shared one's ideas stay in the global
    // graph, where they already were.
    for table in ["graph_edges", "graph_nodes"] {
        conn.execute(
            &format!("DELETE FROM {table} WHERE project_id IN (SELECT id FROM projects WHERE id = ?1 AND isolated = 1)"),
            params![id],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(&format!("UPDATE {table} SET project_id = NULL WHERE project_id = ?1"), params![id])
            .map_err(|e| e.to_string())?;
    }
    // The same for the documents read from its files. The chats stay, so
    // documents attached in them stay too.
    conn.execute("DELETE FROM documents WHERE owner = ?1", params![id])
        .map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM projects WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn search_projects(query: String, db: State<'_, Database>) -> Result<Vec<Project>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let pattern = format!("%{}%", query);
    let sql = format!(
        "SELECT {PROJECT_COLS} FROM projects
         WHERE name LIKE ?1 OR description LIKE ?1
         ORDER BY is_pinned DESC, updated_at DESC LIMIT 20"
    );
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let projects = stmt.query_map(params![pattern], map_project).map_err(|e| e.to_string())?;
    projects.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}
