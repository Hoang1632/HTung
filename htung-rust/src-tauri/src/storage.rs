// OWNED BY: @backend
// Atomic ACID JSON Workspace Storage with Collision-Free Profile IDs, Per-Profile Locking,
// Validated Backup Promotion, fsync Durability & Windows Atomic Replace (P1-07)

use serde_json::Value;
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

static TMP_SEQ: AtomicU64 = AtomicU64::new(1);
static PROFILE_LOCKS: OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();

fn fnv1a_64(input: &str) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in input.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

fn lock_for_profile(key: &str) -> Arc<Mutex<()>> {
    let locks = PROFILE_LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = locks.lock().unwrap_or_else(|e| e.into_inner());
    guard
        .entry(key.to_string())
        .or_insert_with(|| Arc::new(Mutex::new(())))
        .clone()
}

/// Legacy sanitizer (used strictly for read-only migration of pre-v2 profile files).
pub fn get_legacy_safe_account_id(account_id: Option<&str>) -> String {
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

/// Collision-free, traversal-proof, case-distinguishing safe account identifier (<= 64 chars).
/// Distinguishes `a.b` vs `a_b`, `Alice` vs `alice` (even on Windows NTFS), and >64-char IDs.
pub fn get_safe_account_id(account_id: Option<&str>) -> String {
    let raw = match account_id {
        Some(s) if !s.trim().is_empty() => s.trim(),
        _ => return "default".to_string(),
    };
    if raw == "default" {
        return "default".to_string();
    }

    let prefix: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .take(40)
        .collect();

    let hash = fnv1a_64(raw);
    let clean_prefix = if prefix.is_empty() { "profile" } else { &prefix };
    format!("{clean_prefix}-{hash:016x}")
}

pub struct DatabasePaths {
    pub dir: PathBuf,
    pub db_path: PathBuf,
    pub bak_path: PathBuf,
    pub tmp_path: PathBuf,
    pub legacy_db_path: Option<PathBuf>,
    pub legacy_bak_path: Option<PathBuf>,
}

pub fn get_database_paths(base_dir: &Path, account_id: Option<&str>) -> DatabasePaths {
    let safe_id = get_safe_account_id(account_id);
    let legacy_id = get_legacy_safe_account_id(account_id);
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();

    let (legacy_db_path, legacy_bak_path) = if legacy_id != safe_id {
        (
            Some(base_dir.join(format!("workspace-database-{legacy_id}.json"))),
            Some(base_dir.join(format!("workspace-database-{legacy_id}.bak"))),
        )
    } else {
        (None, None)
    };

    DatabasePaths {
        dir: base_dir.to_path_buf(),
        db_path: base_dir.join(format!("workspace-database-{safe_id}.json")),
        bak_path: base_dir.join(format!("workspace-database-{safe_id}.bak")),
        tmp_path: base_dir.join(format!("workspace-database-{safe_id}.{pid}.{seq}.tmp")),
        legacy_db_path,
        legacy_bak_path,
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

/// Strictly parses a JSON file and requires the top-level value to be a JSON Object.
/// Rejects malformed JSON as well as non-object JSON (arrays, primitives, null).
fn read_valid_json_object(path: &Path) -> Result<Value, String> {
    let raw = fs::read_to_string(path).map_err(|e| format!("read error: {e}"))?;
    let val: Value = serde_json::from_str(&raw).map_err(|e| format!("parse error: {e}"))?;
    if !val.is_object() {
        return Err("root JSON value must be an object".to_string());
    }
    Ok(val)
}

/// Load workspace JSON with automatic self-healing fallback to `.bak` and legacy migration.
pub fn load_workspace_from_dir(base_dir: &Path, account_id: Option<&str>) -> Option<Value> {
    let safe_id = get_safe_account_id(account_id);
    let profile_lock = lock_for_profile(&format!("{}:{safe_id}", base_dir.display()));
    let _guard = profile_lock.lock().unwrap_or_else(|e| e.into_inner());

    let paths = get_database_paths(base_dir, account_id);

    if paths.db_path.exists() {
        match read_valid_json_object(&paths.db_path) {
            Ok(val) => return Some(val),
            Err(err) => {
                log_crash(
                    base_dir,
                    "Database Load Error (Primary)",
                    &format!("Primary JSON invalid ({err}), attempting backup recovery"),
                );
            }
        }
    }

    if paths.bak_path.exists() {
        match read_valid_json_object(&paths.bak_path) {
            Ok(val) => return Some(val),
            Err(err) => {
                log_crash(
                    base_dir,
                    "Database Load Error (Backup)",
                    &format!("Backup JSON invalid ({err})"),
                );
            }
        }
    }

    // Transparent migration read from pre-v2 filename if new hashed file doesn't exist yet
    if let Some(ref leg_db) = paths.legacy_db_path {
        if leg_db.exists() {
            if let Ok(val) = read_valid_json_object(leg_db) {
                return Some(val);
            }
        }
    }
    if let Some(ref leg_bak) = paths.legacy_bak_path {
        if leg_bak.exists() {
            if let Ok(val) = read_valid_json_object(leg_bak) {
                return Some(val);
            }
        }
    }

    None
}

/// Replace `target` atomically with `tmp_path` without ever doing a destructive partial copy.
fn atomic_replace_file(tmp_path: &Path, target: &Path) -> Result<(), String> {
    if !target.exists() {
        return fs::rename(tmp_path, target).map_err(|e| format!("atomic rename failed: {e}"));
    }

    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::{ReplaceFileW, REPLACEFILE_WRITE_THROUGH};

        let to_wide = |p: &Path| -> Vec<u16> {
            p.as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect()
        };
        let target_w = to_wide(target);
        let tmp_w = to_wide(tmp_path);

        let ok = unsafe {
            ReplaceFileW(
                target_w.as_ptr(),
                tmp_w.as_ptr(),
                std::ptr::null(),
                REPLACEFILE_WRITE_THROUGH,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if ok != 0 {
            return Ok(());
        }
        let os_err = std::io::Error::last_os_error();
        // Clean up temp file on error without damaging existing primary or backup!
        let _ = fs::remove_file(tmp_path);
        return Err(format!("ReplaceFileW failed: {os_err}"));
    }

    #[cfg(not(windows))]
    {
        fs::rename(tmp_path, target).map_err(|e| {
            let _ = fs::remove_file(tmp_path);
            format!("atomic rename failed: {e}")
        })
    }
}

/// Atomic save with per-profile locking, JSON object validation, unique temp file + fsync,
/// validated backup promotion (NEVER overwrites valid `.bak` with corrupt primary!), and atomic replace.
pub fn save_workspace_to_dir(
    base_dir: &Path,
    account_id: Option<&str>,
    data: &Value,
) -> Result<(), String> {
    if !data.is_object() {
        return Err("Refusing to save non-object workspace JSON".to_string());
    }

    let safe_id = get_safe_account_id(account_id);
    let profile_lock = lock_for_profile(&format!("{}:{safe_id}", base_dir.display()));
    let _guard = profile_lock.lock().unwrap_or_else(|e| e.into_inner());

    let paths = get_database_paths(base_dir, account_id);
    fs::create_dir_all(&paths.dir).map_err(|e| format!("create_dir_all failed: {e}"))?;

    let serialized =
        serde_json::to_string_pretty(data).map_err(|e| format!("serialize failed: {e}"))?;

    // Stage 1: Write unique temporary file & fsync to disk for crash durability
    {
        let mut tmp_file = File::create(&paths.tmp_path)
            .map_err(|e| format!("create tmp failed: {e}"))?;
        tmp_file
            .write_all(serialized.as_bytes())
            .map_err(|e| {
                let _ = fs::remove_file(&paths.tmp_path);
                format!("write tmp failed: {e}")
            })?;
        tmp_file.sync_all().map_err(|e| {
            let _ = fs::remove_file(&paths.tmp_path);
            format!("fsync tmp failed: {e}")
        })?;
    }

    // Stage 2: Promote primary to `.bak` ONLY IF primary currently parses as a valid JSON object!
    // This guarantees a corrupt primary NEVER destroys a healthy backup.
    if paths.db_path.exists() && read_valid_json_object(&paths.db_path).is_ok() {
        let bak_tmp = paths
            .dir
            .join(format!("workspace-database-{safe_id}.bak.{}.tmp", TMP_SEQ.fetch_add(1, Ordering::Relaxed)));
        if fs::copy(&paths.db_path, &bak_tmp).is_ok() {
            if let Ok(f) = OpenOptions::new().write(true).open(&bak_tmp) {
                let _ = f.sync_all();
            }
            let _ = atomic_replace_file(&bak_tmp, &paths.bak_path);
        }
    }

    // Stage 3: Atomic replace `.tmp` -> `.json` (never destructive fallback copy!)
    atomic_replace_file(&paths.tmp_path, &paths.db_path)?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::thread;

    fn fresh_test_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "htung_rust_{name}_{}_{}",
            std::process::id(),
            TMP_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn sanitizes_directory_traversal_and_prevents_collisions() {
        let trav = get_safe_account_id(Some("../../etc/passwd"));
        assert!(!trav.contains('/'));
        assert!(!trav.contains('\\'));
        assert!(!trav.contains(".."));
        assert!(trav.len() <= 64);

        assert_eq!(get_safe_account_id(Some("   ")), "default");
        assert_eq!(get_safe_account_id(None), "default");

        // Special-char collision check (P1-07)
        assert_ne!(get_safe_account_id(Some("a.b")), get_safe_account_id(Some("a_b")));
        // Windows case-insensitive filesystem collision check
        assert_ne!(get_safe_account_id(Some("Alice")), get_safe_account_id(Some("alice")));
        // >64-char truncation collision check
        let long_a = format!("{}A", "x".repeat(90));
        let long_b = format!("{}B", "x".repeat(90));
        assert_ne!(get_safe_account_id(Some(&long_a)), get_safe_account_id(Some(&long_b)));
        assert!(get_safe_account_id(Some(&long_a)).len() <= 64);
    }

    #[test]
    fn rejects_non_object_json_on_save_and_load() {
        let dir = fresh_test_dir("non_object");
        assert!(save_workspace_to_dir(&dir, Some("p1"), &json!([1, 2, 3])).is_err());
        assert!(save_workspace_to_dir(&dir, Some("p1"), &json!("string")).is_err());
        assert!(save_workspace_to_dir(&dir, Some("p1"), &json!(null)).is_err());

        let paths = get_database_paths(&dir, Some("p1"));
        fs::write(&paths.db_path, "[1,2,3]").unwrap();
        assert!(load_workspace_from_dir(&dir, Some("p1")).is_none());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_primary_never_overwrites_healthy_backup() {
        let dir = fresh_test_dir("preserve_bak");

        // Save v1 -> primary=v1; save v2 -> primary=v2, bak=v1
        save_workspace_to_dir(&dir, Some("trader1"), &json!({ "revision": 1, "zoom": 1.1 })).unwrap();
        save_workspace_to_dir(&dir, Some("trader1"), &json!({ "revision": 2, "zoom": 1.2 })).unwrap();

        // Corrupt primary
        let paths = get_database_paths(&dir, Some("trader1"));
        fs::write(&paths.db_path, "{corrupt json").unwrap();

        // Load heals from bak (revision 1)
        let restored = load_workspace_from_dir(&dir, Some("trader1")).unwrap();
        assert_eq!(restored["revision"], 1);

        // Save v3 while primary is corrupt: bak MUST STILL stay healthy v1 (NOT overwritten by corrupt primary!)
        save_workspace_to_dir(&dir, Some("trader1"), &json!({ "revision": 3, "zoom": 1.3 })).unwrap();
        let bak_val = read_valid_json_object(&paths.bak_path).unwrap();
        assert_eq!(bak_val["revision"], 1);
        let prim_val = read_valid_json_object(&paths.db_path).unwrap();
        assert_eq!(prim_val["revision"], 3);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn concurrent_writes_never_corrupt_primary_or_backup() {
        let dir = fresh_test_dir("concurrent");
        let mut handles = Vec::new();
        for t in 0..8u64 {
            let d = dir.clone();
            handles.push(thread::spawn(move || {
                for step in 0..10u64 {
                    let payload = json!({
                        "revision": t * 100 + step,
                        "windows": [],
                        "zoom": 1.0
                    });
                    save_workspace_to_dir(&d, Some("shared_prof"), &payload).unwrap();
                }
            }));
        }
        for h in handles {
            h.join().unwrap();
        }

        let loaded = load_workspace_from_dir(&dir, Some("shared_prof")).unwrap();
        assert!(loaded.is_object());
        assert!(loaded["revision"].is_u64());

        let _ = fs::remove_dir_all(&dir);
    }
}
