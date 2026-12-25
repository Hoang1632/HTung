// OWNED BY: @backend
// Memory Hygiene & Periodic Background Maintenance (5-minute cycle)

use crate::webview_mgr::WebviewManager;
use serde::Serialize;
use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Manager};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanMemoryResult {
    pub success: bool,
    pub freed_webviews: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// [QA-05] Safely clear non-auth WebView2 disk cache folders (Cache, Code Cache, GPUCache, DawnCache).
/// NEVER touches Cookies, Local Storage, IndexedDB, or Session Storage so logins stay intact.
fn clear_webview2_disk_caches(persist_dir: &Path) {
    let default_profile = persist_dir.join("EBWebView").join("Default");
    if !default_profile.exists() {
        return;
    }

    const SAFE_CACHE_DIRS: &[&str] = &["Cache", "Code Cache", "GPUCache", "DawnCache"];
    for dir_name in SAFE_CACHE_DIRS {
        let target = default_profile.join(dir_name);
        if target.is_dir() {
            if let Ok(entries) = fs::read_dir(&target) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.is_dir() {
                        let _ = fs::remove_dir_all(&path);
                    } else {
                        let _ = fs::remove_file(&path);
                    }
                }
            }
        }
    }
}

/// Immediately clean dormant/frozen child webviews and non-auth disk caches to reclaim OS RAM.
pub fn run_clean_memory(app: &AppHandle, mgr: &WebviewManager) -> CleanMemoryResult {
    let freed = mgr.reap_frozen_webviews(app);
    clear_webview2_disk_caches(mgr.persist_dir());
    CleanMemoryResult {
        success: true,
        freed_webviews: freed,
        error: None,
    }
}

/// Spawn a lightweight background Tokio task that cleans up dormant resources every 5 minutes.
pub fn start_periodic_cleaner(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(5 * 60));
        // Skip first immediate tick
        interval.tick().await;
        loop {
            interval.tick().await;
            if let Some(mgr) = app.try_state::<Arc<WebviewManager>>() {
                let _ = mgr.reap_frozen_webviews(&app);
                clear_webview2_disk_caches(mgr.persist_dir());
            }
        }
    });
}
