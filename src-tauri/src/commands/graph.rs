use rusqlite::params;
use serde::{Deserialize, Serialize};
use tauri::State;
use crate::core::graph::{node_key, GLOBAL_ROWS};
use crate::db::Database;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct GraphNode {
    pub id: String,
    pub label: String,
    pub category: String,
    pub color: Option<String>,
    pub x: f64,
    pub y: f64,
    pub metadata: String,
    pub project_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct GraphEdge {
    pub id: String,
    pub source_id: String,
    pub target_id: String,
    pub label: Option<String>,
    pub metadata: String,
    pub project_id: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CreateNodeInput {
    pub label: String,
    pub category: String,
    pub color: Option<String>,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub project_id: Option<String>,
    /// Optional JSON metadata blob (e.g. source_session_id, relevance, conversation_type)
    pub metadata: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CreateEdgeInput {
    pub source_id: String,
    pub target_id: String,
    pub label: Option<String>,
    pub project_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct UpdateNodePositionInput {
    pub id: String,
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct GraphData {
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
}

fn category_to_color(category: &str) -> String {
    match category {
        "ENTITY"   => "#E8853D".to_string(),  // amber  — concrete named things
        "TOPIC"    => "#5A67D8".to_string(),  // indigo — abstract themes/subjects
        "DECISION" => "#D97706".to_string(),  // gold   — choices made
        "ACTION"   => "#059669".to_string(),  // emerald— tasks/next steps
        "QUESTION" => "#8B5CF6".to_string(),  // violet — open questions
        "INSIGHT"  => "#EC4899".to_string(),  // pink   — conclusions/learnings
        "TOOL"     => "#64748B".to_string(),  // slate  — technologies/libraries
        _          => "#5A67D8".to_string(),  // default indigo
    }
}

// project_id = None returns the graph of everything that is shared: an isolated
// workspace keeps its part to itself (T8.4). Some(id) is one workspace's own.
#[tauri::command]
pub async fn get_graph_data(project_id: Option<String>, db: State<'_, Database>) -> Result<GraphData, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;

    let mut node_stmt = conn.prepare(&format!(
        "SELECT id, label, category, color, x, y, metadata, project_id, created_at, updated_at FROM graph_nodes
         WHERE project_id = ?1 OR (?1 IS NULL AND {GLOBAL_ROWS})"
    )).map_err(|e| e.to_string())?;

    let nodes: Vec<GraphNode> = node_stmt.query_map(params![project_id], |row| {
        let category: String = row.get(2)?;
        let color: Option<String> = row.get(3)?;
        Ok(GraphNode {
            id: row.get(0)?,
            label: row.get(1)?,
            color: Some(color.unwrap_or_else(|| category_to_color(&category))),
            category,
            x: row.get(4)?,
            y: row.get(5)?,
            metadata: row.get(6)?,
            project_id: row.get(7)?,
            created_at: row.get(8)?,
            updated_at: row.get(9)?,
        })
    }).map_err(|e| e.to_string())?
    .collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;

    let mut edge_stmt = conn.prepare(&format!(
        "SELECT id, source_id, target_id, label, metadata, project_id, created_at FROM graph_edges
         WHERE project_id = ?1 OR (?1 IS NULL AND {GLOBAL_ROWS})"
    )).map_err(|e| e.to_string())?;

    let edges: Vec<GraphEdge> = edge_stmt.query_map(params![project_id], |row| {
        Ok(GraphEdge {
            id: row.get(0)?,
            source_id: row.get(1)?,
            target_id: row.get(2)?,
            label: row.get(3)?,
            metadata: row.get(4)?,
            project_id: row.get(5)?,
            created_at: row.get(6)?,
        })
    }).map_err(|e| e.to_string())?
    .collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;

    Ok(GraphData { nodes, edges })
}

#[tauri::command]
pub async fn create_graph_node(input: CreateNodeInput, db: State<'_, Database>) -> Result<GraphNode, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;

    // Dedupe on write (D5). Without it, every extraction adds the same names
    // again and the index becomes worse than plain text search. The connection
    // is locked for both the look-up and the insert, so nothing can slip in
    // between: one node per name per project, always.
    let key = node_key(&input.label);
    if !key.is_empty() {
        let mut stmt = conn
            .prepare(
                "SELECT id, label, category, color, x, y, metadata, project_id, created_at, updated_at
                 FROM graph_nodes WHERE COALESCE(project_id, '') = COALESCE(?1, '')",
            )
            .map_err(|e| e.to_string())?;
        let existing = stmt
            .query_map(params![input.project_id], |row| {
                Ok(GraphNode {
                    id: row.get(0)?,
                    label: row.get(1)?,
                    category: row.get(2)?,
                    color: row.get(3)?,
                    x: row.get(4)?,
                    y: row.get(5)?,
                    metadata: row.get(6)?,
                    project_id: row.get(7)?,
                    created_at: row.get(8)?,
                    updated_at: row.get(9)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;

        if let Some(found) = existing.into_iter().find(|n| node_key(&n.label) == key) {
            // The node that is already there wins, with its position and its
            // edges. A second copy would be a node the person has to tidy up.
            return Ok(found);
        }
    }

    let id = uuid::Uuid::new_v4().to_string();
    let now = crate::core::now_rfc3339();
    let color = input.color.unwrap_or_else(|| category_to_color(&input.category));
    let x = input.x.unwrap_or(0.0);
    let y = input.y.unwrap_or(0.0);
    // Use caller-supplied metadata or default to empty JSON object
    let metadata = input.metadata.unwrap_or_else(|| "{}".to_string());

    conn.execute(
        "INSERT INTO graph_nodes (id, label, category, color, x, y, metadata, project_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![id, input.label, input.category, color, x, y, metadata, input.project_id, now, now],
    ).map_err(|e| e.to_string())?;

    Ok(GraphNode {
        id,
        label: input.label,
        category: input.category,
        color: Some(color),
        x, y,
        metadata,
        project_id: input.project_id,
        created_at: now.clone(),
        updated_at: now,
    })
}

#[tauri::command]
pub async fn update_node_metadata(id: String, metadata: String, db: State<'_, Database>) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = crate::core::now_rfc3339();
    conn.execute(
        "UPDATE graph_nodes SET metadata = ?1, updated_at = ?2 WHERE id = ?3",
        params![metadata, now, id],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn create_graph_edge(input: CreateEdgeInput, db: State<'_, Database>) -> Result<GraphEdge, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let id = uuid::Uuid::new_v4().to_string();
    let now = crate::core::now_rfc3339();

    conn.execute(
        "INSERT INTO graph_edges (id, source_id, target_id, label, metadata, project_id, created_at)
         VALUES (?1, ?2, ?3, ?4, '{}', ?5, ?6)",
        params![id, input.source_id, input.target_id, input.label, input.project_id, now],
    ).map_err(|e| e.to_string())?;

    Ok(GraphEdge {
        id,
        source_id: input.source_id,
        target_id: input.target_id,
        label: input.label,
        metadata: "{}".to_string(),
        project_id: input.project_id,
        created_at: now,
    })
}

#[tauri::command]
pub async fn update_node_positions(positions: Vec<UpdateNodePositionInput>, db: State<'_, Database>) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = crate::core::now_rfc3339();
    for pos in positions {
        conn.execute(
            "UPDATE graph_nodes SET x = ?1, y = ?2, updated_at = ?3 WHERE id = ?4",
            params![pos.x, pos.y, now, pos.id],
        ).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn delete_graph_node(id: String, db: State<'_, Database>) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM graph_nodes WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn delete_graph_edge(id: String, db: State<'_, Database>) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM graph_edges WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}
