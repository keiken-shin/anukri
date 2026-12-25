//! The graph: what the chats have named, and how those things hang together.
//!
//! It fills itself after an answer (T8.3), in two passes:
//!
//! 1. **Rules find.** `find` reads the text and lists names, marked terms and
//!    decisions, and which of them stand in the same sentence. Rules miss
//!    little and cost nothing, but they cannot tell a good name from a bad one.
//! 2. **The model checks.** `review` gives the list to the helper model, which
//!    fixes, adds and removes. Its answer is held to a shape by Ollama, and
//!    then to the text by `check`: a name the text does not hold is dropped.
//!
//! Without the second pass nothing is written. An unread list of capitalised
//! words is worse than no graph.
//!
//! `for_prompt` is the way back: the ideas a question touches, and what they
//! link to, as a few lines in the prompt (T8.5).

use crate::core::{blocks, jobs};
use crate::db::Database;
use rusqlite::params;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub const CATEGORIES: [&str; 7] = ["ENTITY", "TOPIC", "DECISION", "ACTION", "QUESTION", "INSIGHT", "TOOL"];

const RELATIONS: [&str; 14] = [
    "uses", "part_of", "depends_on", "leads_to", "answers", "produces", "requires", "enables", "blocks", "implements",
    "extends", "replaces", "contradicts", "relates_to",
];

/// What one reading may put in the graph. A chat that is read after every
/// answer adds a little each time; a flood is a sign of a bad reading.
const MAX_NODES: usize = 10;
const MAX_LINKS: usize = 14;

/// Words that say nothing about what a text is about.
const STOP: &[&str] = &[
    "a", "about", "after", "all", "also", "an", "and", "any", "are", "as", "at", "be", "because", "been", "but", "by",
    "can", "could", "did", "do", "does", "for", "from", "had", "has", "have", "here", "how", "i", "if", "in", "into",
    "is", "it", "its", "just", "like", "make", "may", "me", "more", "most", "my", "new", "no", "not", "now", "of", "on",
    "one", "only", "or", "other", "our", "out", "please", "should", "so", "some", "tell", "than", "that", "the",
    "their", "them", "then", "there", "these", "they", "this", "those", "to", "up", "us", "use", "used", "using",
    "was", "we", "were", "what", "when", "where", "which", "who", "why", "will", "with", "would", "yes", "you", "your",
];

/// A label reduced to what it means, for comparing two of them.
///
/// Lower case, letters and digits only, one space between words. "Step cap",
/// "step-cap" and "Step  Cap!" all become `step cap`.
///
/// Nothing clever on purpose. It catches the duplicates that actually happen,
/// and it can never merge two ideas that a person would call different.
/// "Token budget" and "context budget" still land as two; telling those apart
/// is the model's part of the job, which is shown the names already there.
pub fn node_key(label: &str) -> String {
    let mut key = String::with_capacity(label.len());
    let mut space = false;
    for c in label.chars() {
        // `is_alphanumeric` leaves out the vowel signs of scripts such as
        // Devanagari, so a mark counts as part of the word it stands in.
        if c.is_alphanumeric() || (!c.is_ascii() && !c.is_whitespace() && !is_punctuation(c)) {
            if space && !key.is_empty() {
                key.push(' ');
            }
            space = false;
            key.extend(c.to_lowercase());
        } else {
            space = true;
        }
    }
    key
}

/// Punctuation outside ASCII: dashes, quotes, bullets, and the like.
fn is_punctuation(c: char) -> bool {
    matches!(c, '\u{a0}'..='\u{bf}' | '\u{2000}'..='\u{206f}' | '\u{2190}'..='\u{2bff}' | '\u{3000}'..='\u{303f}' | '\u{d7}' | '\u{f7}')
}

/// The words of a text that carry meaning, cut to a rough stem, so "lives"
/// meets "live" and "sensors" meets "sensor".
pub fn stems(text: &str) -> HashSet<String> {
    node_key(text)
        .split(' ')
        .filter(|w| !w.is_empty() && !STOP.contains(w))
        .map(stem)
        .collect()
}

/// ponytail: the first five letters. Wrong for a few pairs ("commit",
/// "committee"), right for the plurals and tenses that matter, and it needs no
/// word list per language. A real stemmer if false matches show up.
fn stem(word: &str) -> String {
    word.chars().take(5).collect()
}

/// Something the rules think is worth a place in the graph.
#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    pub label: String,
    pub category: &'static str,
    pub score: usize,
}

/// Names, marked terms, decisions and open jobs, best first, and the pairs
/// that stand in the same sentence.
///
/// `asked` is what the person wrote and `answered` what the model wrote. Their
/// own words count for more: a chat is about what they came with.
pub fn find(asked: &str, answered: &str, known: &[String]) -> (Vec<Found>, Vec<(String, String)>) {
    let mut found: HashMap<String, Found> = HashMap::new();
    let mut together: HashMap<(String, String), usize> = HashMap::new();

    for (text, weight) in [(asked, 3), (answered, 1)] {
        for line in outside_code(text).lines() {
            for sentence in sentences(line) {
                let mut here: Vec<String> = Vec::new();
                for (label, category) in named_in(sentence, weight > 1, known) {
                    let key = node_key(&label);
                    if key.is_empty() || key.split(' ').all(|w| STOP.contains(&w)) {
                        continue;
                    }
                    let f = found.entry(key.clone()).or_insert(Found { label, category, score: 0 });
                    f.score += weight;
                    if !here.contains(&key) {
                        here.push(key);
                    }
                }
                for (i, a) in here.iter().enumerate() {
                    for b in &here[i + 1..] {
                        let pair = if a < b { (a.clone(), b.clone()) } else { (b.clone(), a.clone()) };
                        *together.entry(pair).or_default() += 1;
                    }
                }
            }
        }
    }

    let mut best: Vec<(String, Found)> = found.into_iter().collect();
    best.sort_by(|(ka, a), (kb, b)| b.score.cmp(&a.score).then(ka.cmp(kb)));
    best.truncate(20);
    let labels: HashMap<&str, &str> = best.iter().map(|(k, f)| (k.as_str(), f.label.as_str())).collect();
    let mut pairs: Vec<((&str, &str), usize)> = together
        .iter()
        .filter_map(|((a, b), n)| Some(((*labels.get(a.as_str())?, *labels.get(b.as_str())?), *n)))
        .collect();
    pairs.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let pairs = pairs.into_iter().take(20).map(|((a, b), _)| (a.to_string(), b.to_string())).collect();
    (best.into_iter().map(|(_, f)| f).collect(), pairs)
}

/// The text without its fenced code: a listing names things by the dozen.
fn outside_code(text: &str) -> String {
    let mut code = false;
    text.lines()
        .filter(|l| {
            let fence = l.trim_start().starts_with("```");
            code ^= fence;
            !code && !fence
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// A line cut at the ends of its sentences. "v2.1" and "main.rs" stay whole,
/// because an end is followed by a space.
fn sentences(line: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut from = 0;
    let mut end = false;
    for (i, c) in line.char_indices() {
        if end && c.is_whitespace() {
            out.push(line[from..i].trim());
            from = i;
        }
        end = matches!(c, '.' | '!' | '?' | ';');
    }
    out.push(line[from..].trim());
    out.retain(|s| !s.is_empty());
    out
}

/// How a person says that something was settled.
const DECIDED: [&str; 7] = ["we decided to ", "i decided to ", "we chose ", "i chose ", "let's go with ", "we will use ", "decision: "];

fn named_in(sentence: &str, theirs: bool, known: &[String]) -> Vec<(String, &'static str)> {
    let mut out: Vec<(String, &'static str)> = Vec::new();

    // Marked by the writer: `code` and **bold**.
    for (mark, category) in [("`", "TOOL"), ("**", "TOPIC")] {
        for term in sentence.split(mark).skip(1).step_by(2) {
            let term = term.trim().trim_end_matches(':').trim();
            let words = term.split_whitespace().count();
            if (1..=4).contains(&words) && (2..=40).contains(&term.chars().count()) && term.chars().any(char::is_alphabetic) {
                let is_file = mark == "`" && (term.contains('/') || term.rsplit_once('.').is_some_and(|(_, e)| (1..=5).contains(&e.len())));
                out.push((term.to_string(), if is_file { "ENTITY" } else { category }));
            }
        }
    }

    // An open job, in a list or in the person's own words.
    if let Some(job) = sentence.strip_prefix("- [ ] ").or_else(|| sentence.strip_prefix("TODO: ")) {
        out.push((first_words(job, 6), "ACTION"));
    }
    if theirs {
        // ASCII only, so a place in it is the same place in the original.
        let lower = sentence.to_ascii_lowercase();
        if let Some(after) = DECIDED.iter().find_map(|d| Some(lower.find(d)? + d.len())) {
            out.push((first_words(&sentence[after..], 6), "DECISION"));
        }
    }

    // Names: capitalised words in a row. The first word of a sentence is
    // always capitalised, so alone it needs more: a digit, or a capital inside.
    let plain: String = sentence.replace(['`', '*'], " ");
    let words: Vec<&str> = plain.split_whitespace().collect();
    let mut run: Vec<&str> = Vec::new();
    let mut start = 0;
    let mut close = |run: &mut Vec<&str>, start: usize| {
        if !run.is_empty() && run.len() <= 4 && (run.len() > 1 || start > 0 || is_marked_name(run[0])) {
            out.push((run.join(" "), "ENTITY"));
        }
        run.clear();
    };
    for (i, raw) in words.iter().enumerate() {
        let word = raw.trim_matches(|c: char| !c.is_alphanumeric());
        let capital = word.chars().next().is_some_and(|c| c.is_uppercase()) || is_marked_name(word);
        let small = STOP.contains(&word.to_lowercase().as_str());
        if capital && !small && word.chars().count() > 1 {
            if run.is_empty() {
                start = i;
            }
            run.push(word);
            // A comma or a bracket ends a name as surely as a small word.
            if !raw.ends_with(word) {
                close(&mut run, start);
            }
        } else {
            close(&mut run, start);
        }
    }
    close(&mut run, start);

    // Ideas already in the graph, however they are written here.
    let key = format!(" {} ", node_key(sentence));
    for k in known {
        let want = node_key(k);
        if !want.is_empty() && key.contains(&format!(" {} ", want)) {
            out.push((k.clone(), "TOPIC"));
        }
    }
    out
}

/// "DuckDB", "HP-400", "SQL": a name even at the start of a sentence.
fn is_marked_name(word: &str) -> bool {
    word.chars().skip(1).any(char::is_uppercase)
        || (word.chars().any(|c| c.is_ascii_digit()) && word.chars().next().is_some_and(|c| c.is_uppercase()))
}

fn first_words(text: &str, n: usize) -> String {
    let cut = text.split(['.', ',', ';', '(', '\n']).next().unwrap_or_default();
    let mut words: Vec<&str> = cut.split_whitespace().take(n).collect();
    // "store it in DuckDB instead of" was cut in the middle of a thought.
    while words.last().is_some_and(|w| STOP.contains(&w.to_lowercase().as_str()) || w.eq_ignore_ascii_case("instead")) {
        words.pop();
    }
    words.join(" ")
}

const REVIEW_PROMPT: &str = "You check a draft of a knowledge graph made from one chat. Rules found the names, and rules \
make mistakes. Return the graph as it should be.\n\
Keep what someone would want to find again in weeks: people, products, projects, tools, files, decisions, open \
questions, next steps, conclusions.\n\
Leave out general words, headings, examples, and anything named only in passing. Small talk or a one-off question \
gives an empty graph.\n\
Fix a name that is cut off or badly written. Join two names for the same thing. Add what the rules missed. A name is \
1 to 5 words, never a whole sentence, and uses words from the chat. Write it with a capital: \"Store logs in DuckDB\". Use a name from \"Already in the graph\" when it means the same thing.\n\
Categories: ENTITY (a named thing), TOOL (software or a language), TOPIC (a subject), DECISION (something settled), \
ACTION (something to do), QUESTION (still open), INSIGHT (something learned).\n\
Link two ideas only when the chat says how they relate, from the source to the target: \"Sunledger uses DuckDB\". \
Never link two ideas only because they stand close together: from \"I live in Oslo and use Windows\" no link follows.\n\
Facts about the person, such as where they live or what computer they have, are kept elsewhere: leave them out.\n\
Advice and explanations by the assistant are not actions, decisions or insights, unless the person took them up.\n\
In \"remove\", name ideas under \"From this chat\" that are wrong or no longer true. Usually there are none.";

fn review_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "nodes": { "type": "array", "maxItems": MAX_NODES, "items": {
                "type": "object",
                "properties": { "label": { "type": "string" }, "category": { "type": "string", "enum": CATEGORIES } },
                "required": ["label", "category"]
            }},
            "links": { "type": "array", "maxItems": MAX_LINKS, "items": {
                "type": "object",
                "properties": {
                    "source": { "type": "string" },
                    "relation": { "type": "string", "enum": RELATIONS },
                    "target": { "type": "string" }
                },
                "required": ["source", "relation", "target"]
            }},
            "remove": { "type": "array", "maxItems": MAX_NODES, "items": { "type": "string" } }
        },
        "required": ["nodes", "links", "remove"]
    })
}

/// What the model made of the rules' list.
#[derive(Debug, Default, PartialEq)]
pub struct Reviewed {
    pub nodes: Vec<(String, String)>,
    pub links: Vec<(String, String, String)>,
    pub remove: Vec<String>,
}

pub async fn review(
    endpoint: &str,
    model: &str,
    num_ctx: usize,
    text: &str,
    known: &[String],
    from_this_chat: &[String],
    found: &(Vec<Found>, Vec<(String, String)>),
) -> Result<Reviewed, String> {
    let list = |items: &[String]| if items.is_empty() { "none".to_string() } else { items.join(", ") };
    let user = format!(
        "The chat:\n{}\n\nFound by rules:\n{}\n\nSeen in one sentence:\n{}\n\nAlready in the graph: {}\n\nFrom this chat: {}",
        text,
        found.0.iter().map(|f| format!("- {} ({})", f.label, f.category)).collect::<Vec<_>>().join("\n"),
        found.1.iter().map(|(a, b)| format!("- {} + {}", a, b)).collect::<Vec<_>>().join("\n"),
        list(known),
        list(from_this_chat),
    );
    let answer = jobs::chat_json(endpoint, model, num_ctx, REVIEW_PROMPT, &user, review_schema()).await?;
    Ok(check(&answer, text, known))
}

/// Hold the model to the text. A name with no word from the chat was made up,
/// and a link needs both of its ends.
fn check(answer: &Value, text: &str, known: &[String]) -> Reviewed {
    let said = stems(text);
    let known: HashMap<String, &String> = known.iter().map(|k| (node_key(k), k)).collect();
    let real = |label: &str| {
        let words = stems(label);
        let there = words.iter().filter(|w| said.contains(*w)).count();
        !words.is_empty() && there * 2 >= words.len()
    };
    let mut nodes: Vec<(String, String)> = Vec::new();
    let mut names: HashMap<String, String> = HashMap::new();
    for n in answer["nodes"].as_array().into_iter().flatten().take(MAX_NODES) {
        let label = n["label"].as_str().unwrap_or_default().trim();
        let key = node_key(label);
        if key.is_empty() || label.chars().count() > 60 || names.contains_key(&key) || !real(label) {
            continue;
        }
        let category = n["category"].as_str().filter(|c| CATEGORIES.contains(c)).unwrap_or("TOPIC");
        // More than seven words are a sentence, not a name.
        if label.split_whitespace().count() > 7 {
            continue;
        }
        names.insert(key, label.to_string());
        nodes.push((label.to_string(), category.to_string()));
    }

    let mut links = Vec::new();
    let mut seen = HashSet::new();
    for l in answer["links"].as_array().into_iter().flatten().take(MAX_LINKS) {
        let end = |side: &str| {
            let key = node_key(l[side].as_str().unwrap_or_default());
            names.get(&key).cloned().or_else(|| known.get(&key).map(|k| k.to_string())).map(|label| (key, label))
        };
        let (Some((ka, a)), Some((kb, b))) = (end("source"), end("target")) else { continue };
        let pair = if ka < kb { (ka.clone(), kb.clone()) } else { (kb.clone(), ka.clone()) };
        if ka == kb || !seen.insert(pair) {
            continue;
        }
        let relation = l["relation"].as_str().filter(|r| RELATIONS.contains(r)).unwrap_or("relates_to");
        links.push((a, relation.to_string(), b));
    }

    let remove = answer["remove"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| r.as_str())
        .filter(|r| !names.contains_key(&node_key(r)))
        .map(String::from)
        .collect();
    Reviewed { nodes, links, remove }
}

/// Labels in one workspace's part of the graph, newest first, and those that
/// only this chat gave.
pub fn labels(db: &Database, scope: &str, session_id: &str) -> (Vec<String>, Vec<String>) {
    let Ok(conn) = db.conn.lock() else { return Default::default() };
    let Ok(mut stmt) = conn.prepare(
        "SELECT label, metadata FROM graph_nodes WHERE COALESCE(project_id, '') = ?1 ORDER BY updated_at DESC LIMIT 200",
    ) else {
        return Default::default();
    };
    let rows: Vec<(String, String)> = stmt
        .query_map(params![scope], |r| Ok((r.get(0)?, r.get(1)?)))
        .map(|rows| rows.flatten().collect())
        .unwrap_or_default();
    let own = rows.iter().filter(|(_, m)| only_from(m, session_id)).map(|(l, _)| l.clone()).collect();
    (rows.into_iter().map(|(l, _)| l).collect(), own)
}

/// Whether the app made this idea by itself, from this one chat. Only such an
/// idea may be taken away without asking.
fn only_from(metadata: &str, session_id: &str) -> bool {
    let Ok(m) = serde_json::from_str::<Value>(metadata) else { return false };
    m["auto"] == json!(true) && chats_of(&m) == [session_id]
}

fn chats_of(metadata: &Value) -> Vec<String> {
    match metadata["source_session_ids"].as_array() {
        Some(ids) => ids.iter().filter_map(|i| i.as_str().map(String::from)).collect(),
        None => metadata["source_session_id"].as_str().map(String::from).into_iter().collect(),
    }
}

/// Put a checked reading in the graph. Returns how many ideas and links are
/// new.
pub fn write(
    db: &Database,
    scope: &str,
    session_id: &str,
    r: &Reviewed,
    scores: &[Found],
) -> Result<(usize, usize), String> {
    let mut conn = db.conn.lock().map_err(|e| e.to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let project = (!scope.is_empty()).then_some(scope);
    let now = crate::core::now_rfc3339();

    let mut there: HashMap<String, (String, String)> = {
        let mut stmt = tx
            .prepare("SELECT id, label, metadata FROM graph_nodes WHERE COALESCE(project_id, '') = ?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![scope], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)))
            .map_err(|e| e.to_string())?;
        rows.flatten().map(|(id, label, meta)| (node_key(&label), (id, meta))).collect()
    };

    for label in &r.remove {
        let key = node_key(label);
        if there.get(&key).is_some_and(|(_, m)| only_from(m, session_id)) {
            let (id, _) = there.remove(&key).unwrap_or_default();
            tx.execute("DELETE FROM graph_nodes WHERE id = ?1", params![id]).map_err(|e| e.to_string())?;
        }
    }

    let mut new_nodes = 0;
    for (label, category) in &r.nodes {
        let key = node_key(label);
        let score = scores.iter().find(|f| node_key(&f.label) == key).map_or(1, |f| f.score);
        let relevance = (0.4 + score as f64 * 0.05).min(1.0);
        if let Some((id, meta)) = there.get(&key) {
            let mut m: Value = serde_json::from_str(meta).unwrap_or_else(|_| json!({}));
            let mut chats = chats_of(&m);
            if chats.iter().any(|c| c == session_id) {
                continue;
            }
            chats.push(session_id.to_string());
            m["source_session_ids"] = json!(chats);
            // Named in one more chat, so it matters a little more.
            m["relevance"] = json!((m["relevance"].as_f64().unwrap_or(0.5).max(relevance) + 0.1).min(1.0));
            tx.execute(
                "UPDATE graph_nodes SET metadata = ?1, updated_at = ?2 WHERE id = ?3",
                params![m.to_string(), now, id],
            )
            .map_err(|e| e.to_string())?;
            continue;
        }
        let id = uuid::Uuid::new_v4().to_string();
        let meta = json!({ "auto": true, "source_session_ids": [session_id], "relevance": relevance }).to_string();
        // At 0,0: the screen sees that it has no place yet and arranges.
        tx.execute(
            "INSERT INTO graph_nodes (id, label, category, color, x, y, metadata, project_id, created_at, updated_at)
             VALUES (?1, ?2, ?3, NULL, 0, 0, ?4, ?5, ?6, ?6)",
            params![id, label, category, meta, project, now],
        )
        .map_err(|e| e.to_string())?;
        there.insert(key, (id, meta));
        new_nodes += 1;
    }

    let mut new_links = 0;
    for (a, relation, b) in &r.links {
        let (Some((from, _)), Some((to, _))) = (there.get(&node_key(a)), there.get(&node_key(b))) else { continue };
        new_links += tx
            .execute(
                "INSERT INTO graph_edges (id, source_id, target_id, label, metadata, project_id, created_at)
                 SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
                 WHERE NOT EXISTS (SELECT 1 FROM graph_edges
                                   WHERE (source_id = ?2 AND target_id = ?3) OR (source_id = ?3 AND target_id = ?2))",
                params![
                    uuid::Uuid::new_v4().to_string(),
                    from,
                    to,
                    relation,
                    json!({ "auto": true, "source_session_id": session_id }).to_string(),
                    project,
                    now
                ],
            )
            .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok((new_nodes, new_links))
}

/// Which rows a place may see, as SQL. `?1` is the workspace, or "" outside
/// one. An isolated workspace sees its own and nobody sees it (T8.4).
fn visible(db: &Database, scope: &str) -> &'static str {
    if blocks::is_isolated(db, scope) {
        "project_id = ?1"
    } else {
        "(?1 = ?1 AND (project_id IS NULL OR project_id NOT IN (SELECT id FROM projects WHERE isolated = 1)))"
    }
}

/// The SQL for the page of everything: all but the isolated workspaces.
pub const GLOBAL_ROWS: &str = "(project_id IS NULL OR project_id NOT IN (SELECT id FROM projects WHERE isolated = 1))";

/// The most the graph may take of a prompt, in characters: about 400 tokens.
const PROMPT_CHARS: usize = 1300;

/// What the graph knows about the things a question names, or None.
///
/// ponytail: matched by word, not by meaning. "database" does not find
/// "DuckDB" unless the question names it. Embedding the labels is the upgrade.
pub fn for_prompt(db: &Database, scope: &str, session_id: &str, question: &str) -> Option<String> {
    let asked = stems(question);
    if asked.is_empty() {
        return None;
    }
    struct Node {
        id: String,
        label: String,
        category: String,
        chats: Vec<String>,
        relevance: f64,
    }
    let rows = visible(db, scope);
    let conn = db.conn.lock().ok()?;
    let nodes: Vec<Node> = conn
        .prepare(&format!("SELECT id, label, category, metadata FROM graph_nodes WHERE {rows}"))
        .ok()?
        .query_map(params![scope], |r| {
            let m: Value = serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or_default();
            Ok(Node {
                id: r.get(0)?,
                label: r.get(1)?,
                category: r.get(2)?,
                chats: chats_of(&m),
                relevance: m["relevance"].as_f64().unwrap_or(0.5),
            })
        })
        .ok()?
        .flatten()
        .collect();

    // At least half of a name's words, and never on one tiny word alone.
    let mut hits: Vec<(f64, &Node)> = nodes
        .iter()
        // What only this chat said is in the conversation already.
        .filter(|n| n.chats.iter().any(|c| c != session_id) || n.chats.is_empty())
        .filter_map(|n| {
            let words = stems(&n.label);
            let met: Vec<_> = words.iter().filter(|w| asked.contains(*w)).collect();
            let enough = met.len() * 2 >= words.len() && met.iter().any(|w| w.chars().count() > 2);
            enough.then(|| (met.len() as f64 / words.len() as f64 + n.relevance, n))
        })
        .collect();
    if hits.is_empty() {
        return None;
    }
    hits.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.label.cmp(&b.1.label)));
    hits.truncate(6);

    let name: HashMap<&str, &str> = nodes.iter().map(|n| (n.id.as_str(), n.label.as_str())).collect();
    let links: Vec<(String, String, String)> = conn
        .prepare(&format!("SELECT source_id, COALESCE(label, 'relates_to'), target_id FROM graph_edges WHERE {rows}"))
        .ok()?
        .query_map(params![scope], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .ok()?
        .flatten()
        .collect();
    let title = |id: &String| {
        conn.query_row("SELECT title FROM sessions WHERE id = ?1", params![id], |r| r.get::<_, String>(0)).ok()
    };

    let mut out = String::from(
        "# From earlier chats\nNames that came up before, and how they were linked. Found automatically: use it when it \
         helps, and do not cite it as a source.\n",
    );
    let mut told = HashSet::new();
    for (_, n) in hits {
        let mut line = format!("- {} ({})", n.label, n.category.to_lowercase());
        let of: Vec<String> = links
            .iter()
            .filter(|(a, _, b)| *a == n.id || *b == n.id)
            .filter(|l| told.insert((*l).clone()))
            .filter_map(|(a, r, b)| Some(format!("{} {} {}", name.get(a.as_str())?, r.replace('_', " "), name.get(b.as_str())?)))
            .take(5)
            .collect();
        if !of.is_empty() {
            line.push_str(&format!(": {}", of.join("; ")));
        }
        let chats: Vec<String> = n
            .chats
            .iter()
            .rev()
            .filter(|c| *c != session_id)
            .filter_map(title)
            .take(2)
            .map(|t| format!("\"{}\"", t))
            .collect();
        if !chats.is_empty() {
            line.push_str(&format!(". Talked about in {}", chats.join(" and ")));
        }
        if out.chars().count() + line.chars().count() > PROMPT_CHARS {
            break;
        }
        out.push_str(&line);
        out.push('\n');
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn labels_of(asked: &str, answered: &str) -> Vec<String> {
        find(asked, answered, &[]).0.into_iter().map(|f| f.label).collect()
    }

    #[test]
    fn the_same_name_written_differently_is_one_node() {
        for name in ["Step cap", "step-cap", "  Step  Cap!  ", "STEP CAP", "step/cap"] {
            assert_eq!(node_key(name), "step cap", "{name:?}");
        }
        assert_ne!(node_key("Token budget"), node_key("Context budget"));
        assert_ne!(node_key("read_file"), node_key("read_files"));
        assert_eq!(node_key("---"), "", "no letters means no key, so it is never merged");
        assert_eq!(node_key("Phase 5"), "phase 5");
        assert_eq!(node_key("अनुकृति"), "अनुकृति");
        assert_eq!(node_key("a \u{2014} b"), "a b");
    }

    #[test]
    fn small_words_carry_no_meaning() {
        assert_eq!(stems("The pump of the house"), HashSet::from(["pump".to_string(), "house".to_string()]));
        assert!(stems("what is it for").is_empty());
    }

    #[test]
    fn the_rules_find_names_and_marked_terms() {
        let got = labels_of(
            "Sunledger stores its logs in DuckDB. We decided to drop the old CSV import.",
            "**Column store**: fast for scans. Run `duckdb logs.db`. The file is `src/import.rs`.",
        );
        for want in ["DuckDB", "Column store", "src/import.rs", "drop the old CSV import"] {
            assert!(got.iter().any(|l| l == want), "{want} is missing from {got:?}");
        }
    }

    #[test]
    fn the_start_of_a_sentence_is_not_a_name() {
        let got = labels_of("Tell me more. Running late. However it works.", "");
        assert!(got.is_empty(), "{got:?}");
        assert_eq!(labels_of("HP-400 leaks.", ""), ["HP-400"], "but a marked one is");
    }

    #[test]
    fn code_blocks_are_not_read() {
        assert!(labels_of("", "```rust\nlet Foo = Bar::New();\n```").is_empty());
    }

    #[test]
    fn names_in_one_sentence_are_a_pair() {
        let (_, pairs) = find("We moved Sunledger to DuckDB. Then came Grafana.", "", &[]);
        assert_eq!(pairs, [("DuckDB".to_string(), "Sunledger".to_string())]);
    }

    #[test]
    fn what_the_model_makes_up_is_dropped() {
        let answer = json!({
            "nodes": [
                { "label": "DuckDB", "category": "TOOL" },
                { "label": "Sunledger", "category": "NOT ONE" },
                { "label": "Quantum teleporter", "category": "ENTITY" },
                { "label": "duckdb", "category": "TOOL" }
            ],
            "links": [
                { "source": "Sunledger", "relation": "uses", "target": "duckdb" },
                { "source": "DuckDB", "relation": "part_of", "target": "Sunledger" },
                { "source": "Sunledger", "relation": "uses", "target": "Quantum teleporter" },
                { "source": "Sunledger", "relation": "hugs", "target": "Old idea" }
            ],
            "remove": ["DuckDB", "Wrong idea"]
        });
        let r = check(&answer, "Sunledger keeps its logs in DuckDB.", &["Old idea".to_string()]);
        assert_eq!(r.nodes, [("DuckDB".into(), "TOOL".into()), ("Sunledger".into(), "TOPIC".into())]);
        assert_eq!(
            r.links,
            [
                ("Sunledger".into(), "uses".into(), "DuckDB".into()),
                ("Sunledger".into(), "relates_to".into(), "Old idea".into())
            ]
        );
        assert_eq!(r.remove, ["Wrong idea"], "an idea it also kept is not removed");
    }

    fn db() -> Database {
        let d = Database::new(":memory:").unwrap();
        d.conn
            .lock()
            .unwrap()
            .execute_batch(
                "INSERT INTO projects (id, name, created_at, updated_at, isolated) VALUES ('iso', 'I', '', '', 1), ('shared', 'S', '', '', 0);
                 INSERT INTO sessions (id, title, created_at, updated_at) VALUES ('c1', 'Log store', '', ''), ('c2', 'Next', '', '');",
            )
            .unwrap();
        d
    }

    fn reading(names: &[&str], links: &[(&str, &str, &str)], remove: &[&str]) -> Reviewed {
        Reviewed {
            nodes: names.iter().map(|n| (n.to_string(), "ENTITY".to_string())).collect(),
            links: links.iter().map(|(a, r, b)| (a.to_string(), r.to_string(), b.to_string())).collect(),
            remove: remove.iter().map(|r| r.to_string()).collect(),
        }
    }

    #[test]
    fn a_second_reading_adds_only_what_is_new() {
        let d = db();
        let r = reading(&["Sunledger", "DuckDB"], &[("Sunledger", "uses", "DuckDB")], &[]);
        assert_eq!(write(&d, "shared", "c1", &r, &[]).unwrap(), (2, 1));
        assert_eq!(write(&d, "shared", "c1", &r, &[]).unwrap(), (0, 0));
        assert_eq!(write(&d, "shared", "c2", &r, &[]).unwrap(), (0, 0));
        // Two chats gave it now, so one of them cannot take it away.
        write(&d, "shared", "c1", &reading(&[], &[], &["DuckDB"]), &[]).unwrap();
        assert_eq!(labels(&d, "shared", "c1").0.len(), 2);
    }

    #[test]
    fn only_the_apps_own_ideas_can_be_removed() {
        let d = db();
        d.conn
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO graph_nodes (id, label, category, x, y, metadata, created_at, updated_at) VALUES ('n', 'Mine', 'TOPIC', 0, 0, '{}', '', '')",
                [],
            )
            .unwrap();
        write(&d, "", "c1", &reading(&["Slip"], &[], &[]), &[]).unwrap();
        write(&d, "", "c1", &reading(&[], &[], &["Mine", "Slip"]), &[]).unwrap();
        assert_eq!(labels(&d, "", "c1").0, ["Mine"]);
    }

    #[test]
    fn a_question_brings_back_what_it_names() {
        let d = db();
        write(&d, "shared", "c1", &reading(&["Sunledger", "DuckDB"], &[("Sunledger", "uses", "DuckDB")], &[]), &[]).unwrap();
        let got = for_prompt(&d, "", "c2", "What does sunledger store its logs in?").unwrap();
        assert!(got.contains("Sunledger uses DuckDB"), "{got}");
        assert!(got.contains("\"Log store\""), "{got}");
        assert!(for_prompt(&d, "", "c2", "What time is it?").is_none());
        assert!(for_prompt(&d, "", "c1", "And Sunledger?").is_none(), "this chat said it itself");
    }

    #[test]
    fn an_isolated_workspace_neither_gives_nor_takes() {
        let d = db();
        write(&d, "iso", "c1", &reading(&["Secret plan"], &[], &[]), &[]).unwrap();
        write(&d, "", "c1", &reading(&["Sunledger"], &[], &[]), &[]).unwrap();
        assert!(for_prompt(&d, "", "c2", "the secret plan").is_none(), "nothing goes out");
        assert!(for_prompt(&d, "shared", "c2", "the secret plan").is_none());
        assert!(for_prompt(&d, "iso", "c2", "about Sunledger").is_none(), "nothing comes in");
        assert!(for_prompt(&d, "iso", "c2", "the secret plan").is_some());
    }
}
