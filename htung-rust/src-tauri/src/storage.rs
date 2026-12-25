// OWNED BY: @backend
// Atomic ACID JSON Workspace Storage with Collision-Free Profile IDs, Per-Profile Locking,
// Explicit Missing/Valid/Corrupt/IoError Status, Validated Backup Promotion, Legacy Collision Guard,
// fsync Durability & Windows Atomic Replace (P1-07, R2-3)

use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

static TMP_SEQ: AtomicU64 = AtomicU64::new(1);
static PROFILE_LOCKS: OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();

#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum LoadWorkspaceResult {
    Valid {
        data: Value,
        #[serde(rename = "recoveredFromBackup")]
        recovered_from_backup: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        warning: Option<String>,
    },
    Missing,
    Corrupt {
        error: String,
    },
    IoError {
        error: String,
    },
}

enum FileReadStatus {
    Ok(Value),
    NotFound,
    Corrupt(String),
    IoError(String),
}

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

fn normalized_raw_account_id(account_id: Option<&str>) -> String {
    match account_id {
        Some(s) if !s.trim().is_empty() => s.trim().to_string(),
        _ => "default".to_string(),
    }
}

/// Legacy sanitizer (used strictly for guarded read-only migration of pre-v2 profile files).
pub fn get_legacy_safe_account_id(account_id: Option<&str>) -> String {
    let raw = normalized_raw_account_id(account_id);
    if raw == "default" {
        return "default".to_string();
    }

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
    let raw = normalized_raw_account_id(account_id);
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

    let hash = fnv1a_64(&raw);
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
    pub legacy_owner_path: Option<PathBuf>,
}

pub fn get_database_paths(base_dir: &Path, account_id: Option<&str>) -> DatabasePaths {
    let safe_id = get_safe_account_id(account_id);
    let legacy_id = get_legacy_safe_account_id(account_id);
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();

    let (legacy_db_path, legacy_bak_path, legacy_owner_path) = if legacy_id != safe_id {
        (
            Some(base_dir.join(format!("workspace-database-{legacy_id}.json"))),
            Some(base_dir.join(format!("workspace-database-{legacy_id}.bak"))),
            Some(base_dir.join(format!("workspace-database-{legacy_id}.owner"))),
        )
    } else {
        (None, None, None)
    };

    DatabasePaths {
        dir: base_dir.to_path_buf(),
        db_path: base_dir.join(format!("workspace-database-{safe_id}.json")),
        bak_path: base_dir.join(format!("workspace-database-{safe_id}.bak")),
        tmp_path: base_dir.join(format!("workspace-database-{safe_id}.{pid}.{seq}.tmp")),
        legacy_db_path,
        legacy_bak_path,
        legacy_owner_path,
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

/// Strictly classifies file read + JSON parsing so I/O failures and corrupt JSON
/// are NEVER collapsed into `NotFound`/`Missing`.
fn read_json_classified(path: &Path) -> FileReadStatus {
    match fs::read_to_string(path) {
        Ok(raw) => match serde_json::from_str::<Value>(&raw) {
            Ok(val) if val.is_object() => FileReadStatus::Ok(val),
            Ok(_) => FileReadStatus::Corrupt("root JSON value must be an object".to_string()),
            Err(e) => FileReadStatus::Corrupt(format!("JSON parse error: {e}")),
        },
        Err(e) if e.kind() == ErrorKind::NotFound => FileReadStatus::NotFound,
        Err(e) => FileReadStatus::IoError(format!("I/O read error: {e}")),
    }
}

fn read_valid_json_object(path: &Path) -> Result<Value, String> {
    match read_json_classified(path) {
        FileReadStatus::Ok(v) => Ok(v),
        FileReadStatus::NotFound => Err("not found".to_string()),
        FileReadStatus::Corrupt(e) | FileReadStatus::IoError(e) => Err(e),
    }
}

/// Guarded legacy migration check:
/// - Never imports a legacy file already claimed by another profile (`.owner` mismatch or `_profileOwner` mismatch).
/// - Never silently shares an unowned punctuation-colliding legacy file (e.g. `a.b` vs `a_b`) or case-colliding file (`Alice` vs `alice`).
fn try_load_legacy_guarded(
    paths: &DatabasePaths,
    raw_id: &str,
    legacy_id: &str,
) -> Option<LoadWorkspaceResult> {
    let leg_db = paths.legacy_db_path.as_ref()?;
    let leg_bak = paths.legacy_bak_path.as_ref();
    let owner_path = paths.legacy_owner_path.as_ref();

    // Check if any legacy file exists at all
    let db_status = read_json_classified(leg_db);
    let bak_status = leg_bak
        .map(|p| read_json_classified(p))
        .unwrap_or(FileReadStatus::NotFound);

    if matches!(db_status, FileReadStatus::NotFound)
        && matches!(bak_status, FileReadStatus::NotFound)
    {
        return None;
    }

    // If an owner claim already exists, ONLY the exact original raw_id may read this legacy file!
    if let Some(op) = owner_path {
        if let Ok(existing_owner) = fs::read_to_string(op) {
            if existing_owner.trim() != raw_id {
                return None;
            }
        }
    }

    let check_candidate = |val: Value, from_bak: bool| -> Option<LoadWorkspaceResult> {
        // Explicit metadata owner check if present inside JSON
        if let Some(meta_owner) = val.get("_profileOwner").and_then(|v| v.as_str()) {
            if meta_owner != raw_id {
                return None;
            }
        } else {
            // Unowned pre-v2 file: require exact non-sanitized match (`raw_id == legacy_id`) so
            // punctuation-colliding profiles like `a.b` NEVER silently inherit `a_b`'s file!
            if raw_id != legacy_id {
                return None;
            }
        }

        // Claim ownership atomically for this exact raw_id so a case-colliding profile (`Alice` vs `alice`)
        // cannot subsequently import the same legacy file on Windows NTFS.
        if let Some(op) = owner_path {
            if !op.exists() {
                let _ = fs::write(op, raw_id);
            }
        }

        Some(LoadWorkspaceResult::Valid {
            data: val,
            recovered_from_backup: from_bak,
            warning: Some(if from_bak {
                "Đã nạp từ tệp backup cũ (legacy .bak).".to_string()
            } else {
                "Đã chuyển đổi an toàn từ tệp hồ sơ cũ (legacy).".to_string()
            }),
        })
    };

    match db_status {
        FileReadStatus::Ok(val) => check_candidate(val, false),
        FileReadStatus::NotFound | FileReadStatus::Corrupt(_) | FileReadStatus::IoError(_) => {
            match bak_status {
                FileReadStatus::Ok(val) => check_candidate(val, true),
                _ => None,
            }
        }
    }
}

/// Load workspace JSON returning an explicit discriminated status (`Valid` | `Missing` | `Corrupt` | `IoError`).
/// - NEVER turns corrupt files or I/O errors into `Missing`.
/// - NEVER falls back to legacy files when the new hashed primary/backup file already exists but is corrupt.
/// - Preserves original corrupt file bytes untouched on disk.
pub fn load_workspace_from_dir(base_dir: &Path, account_id: Option<&str>) -> LoadWorkspaceResult {
    let raw_id = normalized_raw_account_id(account_id);
    let safe_id = get_safe_account_id(account_id);
    let legacy_id = get_legacy_safe_account_id(account_id);
    let profile_lock = lock_for_profile(&format!("{}:{safe_id}", base_dir.display()));
    let _guard = profile_lock.lock().unwrap_or_else(|e| e.into_inner());

    let paths = get_database_paths(base_dir, account_id);

    let primary_status = read_json_classified(&paths.db_path);
    match primary_status {
        FileReadStatus::Ok(val) => {
            return LoadWorkspaceResult::Valid {
                data: val,
                recovered_from_backup: false,
                warning: None,
            };
        }
        FileReadStatus::Corrupt(ref err) => {
            log_crash(
                base_dir,
                "Database Load Error (Primary Corrupt)",
                &format!("Primary JSON invalid ({err}), attempting backup recovery"),
            );
        }
        FileReadStatus::IoError(ref err) => {
            log_crash(
                base_dir,
                "Database Load Error (Primary I/O)",
                &format!("Primary I/O failed ({err}), attempting backup recovery"),
            );
        }
        FileReadStatus::NotFound => {}
    }

    let backup_status = read_json_classified(&paths.bak_path);
    match backup_status {
        FileReadStatus::Ok(val) => {
            let warn = match &primary_status {
                FileReadStatus::Corrupt(e) => {
                    Some(format!("Tệp chính bị hỏng ({e}); đã khôi phục từ bản sao lưu .bak."))
                }
                FileReadStatus::IoError(e) => {
                    Some(format!("Lỗi đọc tệp chính ({e}); đã khôi phục từ bản sao lưu .bak."))
                }
                FileReadStatus::NotFound => {
                    Some("Không thấy tệp chính; đã khôi phục từ bản sao lưu .bak.".to_string())
                }
                FileReadStatus::Ok(_) => None,
            };
            return LoadWorkspaceResult::Valid {
                data: val,
                recovered_from_backup: true,
                warning: warn,
            };
        }
        FileReadStatus::Corrupt(ref err) => {
            log_crash(
                base_dir,
                "Database Load Error (Backup Corrupt)",
                &format!("Backup JSON invalid ({err})"),
            );
        }
        FileReadStatus::IoError(ref err) => {
            log_crash(
                base_dir,
                "Database Load Error (Backup I/O)",
                &format!("Backup I/O failed ({err})"),
            );
        }
        FileReadStatus::NotFound => {}
    }

    // If EITHER new hashed primary OR backup existed (and failed with Corrupt/IoError),
    // STOP IMMEDIATELY: never silently fall back to legacy files or pretend profile is Missing!
    match (&primary_status, &backup_status) {
        (FileReadStatus::IoError(e), _) | (_, FileReadStatus::IoError(e)) => {
            return LoadWorkspaceResult::IoError { error: e.clone() };
        }
        (FileReadStatus::Corrupt(e), _) | (_, FileReadStatus::Corrupt(e)) => {
            return LoadWorkspaceResult::Corrupt { error: e.clone() };
        }
        (FileReadStatus::NotFound, FileReadStatus::NotFound) => {}
        _ => {}
    }

    // Only when NEITHER hashed primary NOR hashed backup exists, attempt guarded legacy migration.
    if let Some(migrated) = try_load_legacy_guarded(&paths, &raw_id, &legacy_id) {
        return migrated;
    }

    LoadWorkspaceResult::Missing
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

/// Atomic save with per-profile locking, JSON object validation, `_profileOwner` stamp,
/// unique temp file + fsync, validated backup promotion (NEVER overwrites valid `.bak` with corrupt primary!),
/// and atomic replace.
pub fn save_workspace_to_dir(
    base_dir: &Path,
    account_id: Option<&str>,
    data: &Value,
) -> Result<(), String> {
    if !data.is_object() {
        return Err("Refusing to save non-object workspace JSON".to_string());
    }

    let raw_id = normalized_raw_account_id(account_id);
    let safe_id = get_safe_account_id(account_id);
    let profile_lock = lock_for_profile(&format!("{}:{safe_id}", base_dir.display()));
    let _guard = profile_lock.lock().unwrap_or_else(|e| e.into_inner());

    let paths = get_database_paths(base_dir, account_id);
    fs::create_dir_all(&paths.dir).map_err(|e| format!("create_dir_all failed: {e}"))?;

    let mut stamped = data.clone();
    if let Some(obj) = stamped.as_object_mut() {
        obj.insert("_profileOwner".to_string(), Value::String(raw_id));
    }

    let serialized =
        serde_json::to_string_pretty(&stamped).map_err(|e| format!("serialize failed: {e}"))?;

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
    if paths.db_path.exists() && read_valid_json_object(&paths.db_path).is_ok() {
        let bak_tmp = paths.dir.join(format!(
            "workspace-database-{safe_id}.bak.{}.tmp",
            TMP_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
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
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn sanitizes_directory_traversal_and_prevents_collisions() {
        assert_eq!(get_safe_account_id(None), "default");
        assert_eq!(get_safe_account_id(Some("   ")), "default");
        assert_eq!(get_safe_account_id(Some("default")), "default");

        let trav = get_safe_account_id(Some("../../etc/passwd"));
        assert!(!trav.contains('/'));
        assert!(!trav.contains('\\'));
        assert!(!trav.contains(".."));
        assert!(trav.len() <= 64);

        assert_ne!(
            get_safe_account_id(Some("a.b")),
            get_safe_account_id(Some("a_b"))
        );
        assert_ne!(
            get_safe_account_id(Some("Alice")).to_ascii_lowercase(),
            get_safe_account_id(Some("alice")).to_ascii_lowercase()
        );
        let long_a = format!("{}A", "x".repeat(70));
        let long_b = format!("{}B", "x".repeat(70));
        assert_ne!(
            get_safe_account_id(Some(&long_a)),
            get_safe_account_id(Some(&long_b))
        );
        assert!(get_safe_account_id(Some(&long_a)).len() <= 64);
    }

    #[test]
    fn missing_profile_returns_missing() {
        let dir = fresh_test_dir("missing_status");
        let res = load_workspace_from_dir(&dir, Some("brand_new_profile"));
        assert_eq!(res, LoadWorkspaceResult::Missing);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_non_object_json_on_save_and_load() {
        let dir = fresh_test_dir("non_object");
        assert!(save_workspace_to_dir(&dir, Some("u1"), &json!([1, 2, 3])).is_err());
        assert!(save_workspace_to_dir(&dir, Some("u1"), &json!("string")).is_err());

        let paths = get_database_paths(&dir, Some("u1"));
        fs::write(&paths.db_path, "[1, 2, 3]").unwrap();
        let res = load_workspace_from_dir(&dir, Some("u1"));
        assert!(matches!(res, LoadWorkspaceResult::Corrupt { .. }));
        // Original corrupt bytes preserved untouched
        assert_eq!(fs::read_to_string(&paths.db_path).unwrap(), "[1, 2, 3]");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_primary_never_overwrites_healthy_backup() {
        let dir = fresh_test_dir("corrupt_primary");

        save_workspace_to_dir(&dir, Some("trader"), &json!({"zoom": 1.0, "rev": 1})).unwrap();
        save_workspace_to_dir(&dir, Some("trader"), &json!({"zoom": 1.5, "rev": 2})).unwrap();

        let paths = get_database_paths(&dir, Some("trader"));
        let corrupt_bytes = "{CORRUPT_PRIMARY";
        fs::write(&paths.db_path, corrupt_bytes).unwrap();

        // Load recovers from .bak and leaves corrupt primary bytes untouched
        let recovered = load_workspace_from_dir(&dir, Some("trader"));
        match recovered {
            LoadWorkspaceResult::Valid {
                data,
                recovered_from_backup,
                ..
            } => {
                assert!(recovered_from_backup);
                assert_eq!(data["rev"], 1);
            }
            other => panic!("Expected backup recovery, got {other:?}"),
        }
        assert_eq!(fs::read_to_string(&paths.db_path).unwrap(), corrupt_bytes);

        // Saving new version while primary is corrupt must NOT copy corrupt primary over valid .bak
        save_workspace_to_dir(&dir, Some("trader"), &json!({"zoom": 2.0, "rev": 3})).unwrap();
        let bak_val = read_valid_json_object(&paths.bak_path).expect(".bak must remain valid JSON");
        assert_eq!(bak_val["rev"], 1);

        let latest = load_workspace_from_dir(&dir, Some("trader"));
        match latest {
            LoadWorkspaceResult::Valid {
                data,
                recovered_from_backup,
                ..
            } => {
                assert!(!recovered_from_backup);
                assert_eq!(data["rev"], 3);
            }
            other => panic!("Expected rev 3, got {other:?}"),
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn both_primary_and_backup_corrupt_returns_corrupt_and_leaves_bytes_untouched() {
        let dir = fresh_test_dir("both_corrupt");
        let paths = get_database_paths(&dir, Some("broken"));
        fs::write(&paths.db_path, "{BROKEN_PRIMARY").unwrap();
        fs::write(&paths.bak_path, "{BROKEN_BACKUP").unwrap();

        let res = load_workspace_from_dir(&dir, Some("broken"));
        assert!(matches!(res, LoadWorkspaceResult::Corrupt { .. }));
        assert_eq!(fs::read_to_string(&paths.db_path).unwrap(), "{BROKEN_PRIMARY");
        assert_eq!(fs::read_to_string(&paths.bak_path).unwrap(), "{BROKEN_BACKUP");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn hashed_primary_corrupt_never_falls_back_to_legacy() {
        let dir = fresh_test_dir("no_legacy_on_corrupt");
        let paths = get_database_paths(&dir, Some("trader01"));
        let leg = paths.legacy_db_path.as_ref().unwrap();
        fs::write(leg, r#"{"zoom": 0.9, "rev": 1}"#).unwrap();
        fs::write(&paths.db_path, "{CORRUPT_NEW_FILE").unwrap();

        let res = load_workspace_from_dir(&dir, Some("trader01"));
        assert!(
            matches!(res, LoadWorkspaceResult::Corrupt { .. }),
            "Must NEVER silently fall back to legacy file when hashed primary exists and is corrupt"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_collision_cannot_be_shared_by_two_profiles() {
        let dir = fresh_test_dir("legacy_collision");
        // Legacy file `workspace-database-a_b.json` (unowned pre-v2)
        let leg_path = dir.join("workspace-database-a_b.json");
        fs::write(&leg_path, r#"{"zoom": 0.77, "windows": []}"#).unwrap();

        // `a.b` had punctuation altered (`a.b` != `a_b`) -> MUST NOT silently steal `a_b`'s file
        assert_eq!(
            load_workspace_from_dir(&dir, Some("a.b")),
            LoadWorkspaceResult::Missing
        );

        // `a_b` exact match claims ownership
        assert!(matches!(
            load_workspace_from_dir(&dir, Some("a_b")),
            LoadWorkspaceResult::Valid { .. }
        ));

        // Case-colliding `A_B` MUST NOT import the same already-claimed legacy file on Windows NTFS
        assert_eq!(
            load_workspace_from_dir(&dir, Some("A_B")),
            LoadWorkspaceResult::Missing
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn io_error_returns_io_error_not_missing() {
        let dir = fresh_test_dir("io_err");
        let paths = get_database_paths(&dir, Some("locked_prof"));
        // Create a directory where the primary JSON file is expected so read_to_string fails with I/O error
        fs::create_dir_all(&paths.db_path).unwrap();

        let res = load_workspace_from_dir(&dir, Some("locked_prof"));
        assert!(
            matches!(res, LoadWorkspaceResult::IoError { .. }),
            "I/O failure must return IoError, never Missing; got {res:?}"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn concurrent_writes_never_corrupt_primary_or_backup() {
        let dir = fresh_test_dir("concurrent");
        let mut handles = Vec::new();
        for i in 0..8 {
            let d = dir.clone();
            handles.push(thread::spawn(move || {
                for step in 0..10 {
                    let payload = json!({
                        "worker": i,
                        "step": step,
                        "windows": []
                    });
                    save_workspace_to_dir(&d, Some("shared_profile"), &payload)
                        .expect("concurrent save must succeed cleanly");
                }
            }));
        }
        for h in handles {
            h.join().unwrap();
        }

        let loaded = load_workspace_from_dir(&dir, Some("shared_profile"));
        assert!(matches!(loaded, LoadWorkspaceResult::Valid { .. }));
        let _ = fs::remove_dir_all(&dir);
    }
}
