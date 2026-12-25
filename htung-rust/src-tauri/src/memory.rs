// OWNED BY: @backend
// Safe Memory Hygiene & Periodic Dormant WebView Reaper (P1-09)
// NOTE: Deliberately does NOT delete live WebView2 disk cache folders while WebView2 is running,
// and NEVER touches Cookies, Local Storage, IndexedDB, or Session Storage.

use crate::webview_mgr::WebviewManager;
use serde::Serialize;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Manager};

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CleanMemoryResult {
    pub success: bool,
    pub freed_webviews: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Protected WebView2 auth/session paths that memory hygiene MUST NEVER remove or alter.
pub const PROTECTED_AUTH_SUBPATHS: &[&str] = &[
    "Cookies",
    "Local Storage",
    "IndexedDB",
    "Session Storage",
    "Network",
];

/// Immediately reap dormant/frozen child webviews without mutating live WebView2 disk caches
/// or touching user login cookies/storage.
pub fn run_clean_memory(app: &AppHandle, mgr: &WebviewManager) -> CleanMemoryResult {
    let freed = mgr.reap_frozen_webviews(app);
    let note = if freed > 0 {
        format!(
            "Đã thu hồi {} WebView đóng băng (không xóa cache đĩa đang chạy hoặc cookie đăng nhập).",
            freed
        )
    } else {
        "Không có WebView đóng băng cần thu hồi (phiên đăng nhập & cache đĩa được giữ nguyên)."
            .to_string()
    };
    CleanMemoryResult {
        success: true,
        freed_webviews: freed,
        note: Some(note),
        error: None,
    }
}

/// Spawn a lightweight background Tokio task that reaps dormant frozen webviews every 5 minutes.
/// Does NOT perform blind filesystem deletion on live WebView2 cache directories.
pub fn start_periodic_cleaner(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(5 * 60));
        // Skip first immediate tick
        interval.tick().await;
        loop {
            interval.tick().await;
            if let Some(mgr) = app.try_state::<Arc<WebviewManager>>() {
                let _ = mgr.reap_frozen_webviews(&app);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protected_auth_subpaths_cover_all_session_stores() {
        assert!(PROTECTED_AUTH_SUBPATHS.contains(&"Cookies"));
        assert!(PROTECTED_AUTH_SUBPATHS.contains(&"Local Storage"));
        assert!(PROTECTED_AUTH_SUBPATHS.contains(&"IndexedDB"));
        assert!(PROTECTED_AUTH_SUBPATHS.contains(&"Session Storage"));
    }

    #[test]
    fn clean_memory_result_serializes_honest_fields() {
        let res = CleanMemoryResult {
            success: true,
            freed_webviews: 2,
            note: Some("reaped".into()),
            error: None,
        };
        let val = serde_json::to_value(&res).expect("serialize CleanMemoryResult");
        assert_eq!(val["success"], true);
        assert_eq!(val["freedWebviews"], 2);
        assert_eq!(val["note"], "reaped");
        assert!(val.get("error").is_none());
    }
}
