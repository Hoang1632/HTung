// OWNED BY: @backend
// Atomic ACID JSON Workspace Storage with Self-Healing (.bak) & Crash Logging

use serde_json::Value;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Sanitize accountId to prevent directory traversal attacks.
pub fn get_safe_account_id(account_id: Option<&str>) -> String {
    let raw = match account_id {
        Some(s) if !s.trim().is_empty() => s.trim(),
        _ => return "default".to_string(),
    };

    let sanitized: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .take(64)
        .collect();

    if sanitized.is_empty() {
        "default".to_string()
    } else {
        sanitized
    }
}

pub struct DatabasePaths {
    pub dir: PathBuf,
    pub db_path: PathBuf,
    pub bak_path: PathBuf,
    pub tmp_path: PathBuf,
}

pub fn get_database_paths(base_dir: &Path, account_id: Option<&str>) -> DatabasePaths {
    let safe_id = get_safe_account_id(account_id);
    DatabasePaths {
        dir: base_dir.to_path_buf(),
        db_path: base_dir.join(format!("workspace-database-{safe_id}.json")),
        bak_path: base_dir.join(format!("workspace-database-{safe_id}.bak")),
        tmp_path: base_dir.join(format!("workspace-database-{safe_id}.tmp")),
    }
}

pub fn log_crash(base_dir: &Path, category: &str, message: &str) {
    let _ = fs::create_dir_all(base_dir);
    let log_path = base_dir.join("crash.log");
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(log_path) {
        let _ = writeln!(file, "[{category}] {ts}: {message}");
    }
}

/// Load workspace JSON with automatic fallback to `.bak` if primary is corrupted.
pub fn load_workspace_from_dir(base_dir: &Path, account_id: Option<&str>) -> Option<Value> {
    let paths = get_database_paths(base_dir, account_id);

    if paths.db_path.exists() {
        match fs::read_to_string(&paths.db_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        {
            Some(val) => return Some(val),
            None => {
                log_crash(
                    base_dir,
                    "Database Load Error (Primary)",
                    "Primary JSON corrupted, attempting backup recovery",
                );
            }
        }
    }

    if paths.bak_path.exists() {
        match fs::read_to_string(&paths.bak_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        {
            Some(val) => return Some(val),
            None => {
                log_crash(
                    base_dir,
                    "Database Load Error (Backup)",
                    "Backup JSON corrupted",
                );
            }
        }
    }

    None
}

/// Atomic save: write `.tmp` -> copy existing `.json` to `.bak` -> rename `.tmp` to `.json`.
pub fn save_workspace_to_dir(
    base_dir: &Path,
    account_id: Option<&str>,
    data: &Value,
) -> Result<(), String> {
    let paths = get_database_paths(base_dir, account_id);
    fs::create_dir_all(&paths.dir).map_err(|e| format!("create_dir_all failed: {e}"))?;

    let serialized =
        serde_json::to_string_pretty(data).map_err(|e| format!("serialize failed: {e}"))?;

    // Stage 1: Write temporary file
    fs::write(&paths.tmp_path, serialized).map_err(|e| format!("write tmp failed: {e}"))?;

    // Stage 2: Backup current valid file if present
    if paths.db_path.exists() {
        let _ = fs::copy(&paths.db_path, &paths.bak_path);
    }

    // Stage 3: Atomic rename (with Windows fallback if target is locked)
    if fs::rename(&paths.tmp_path, &paths.db_path).is_err() {
        fs::copy(&paths.tmp_path, &paths.db_path)
            .map_err(|e| format!("fallback copy failed: {e}"))?;
        let _ = fs::remove_file(&paths.tmp_path);
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sanitizes_directory_traversal() {
        assert_eq!(get_safe_account_id(Some("../../etc/passwd")), "______etc_passwd");
        assert_eq!(get_safe_account_id(Some("   ")), "default");
        assert_eq!(get_safe_account_id(None), "default");
    }

    #[test]
    fn atomic_save_and_self_healing_backup() {
        let dir = std::env::temp_dir().join("htung_rust_storage_test");
        let _ = fs::remove_dir_all(&dir);

        let v1 = json!({ "zoom": 1.25, "ecoMode": true });
        save_workspace_to_dir(&dir, Some("trader1"), &v1).unwrap();
        let v2 = json!({ "zoom": 1.5, "ecoMode": false });
        save_workspace_to_dir(&dir, Some("trader1"), &v2).unwrap();

        // Corrupt primary file to verify backup recovery
        let paths = get_database_paths(&dir, Some("trader1"));
        fs::write(&paths.db_path, "{broken json").unwrap();

        let restored = load_workspace_from_dir(&dir, Some("trader1")).unwrap();
        assert_eq!(restored["zoom"], 1.25);

        let _ = fs::remove_dir_all(&dir);
    }
}
