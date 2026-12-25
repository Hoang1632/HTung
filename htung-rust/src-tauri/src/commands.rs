// OWNED BY: @backend
// Tauri IPC Commands implementing .crewcode/collab/CONTRACT.md + strict main-webview caller checks

use crate::forex::ForexCacheState;
use crate::memory::{run_clean_memory, CleanMemoryResult};
use crate::storage::{
    load_workspace_from_dir, log_crash, save_workspace_to_dir, LoadWorkspaceResult,
};
use crate::webview_mgr::{redact_url_for_log, WebviewManager};
use serde::Serialize;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State, Webview};
use tauri_plugin_opener::OpenerExt;
use url::Url;

/// Resolve workspace storage directory. Supports optional `HTUNG_DATA_DIR` override for
/// isolated QA testing without ever touching the user's real `%APPDATA%\com.htung.app` profile.
pub fn resolve_storage_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(override_dir) = std::env::var("HTUNG_DATA_DIR") {
        let trimmed = override_dir.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed));
        }
    }
    app.path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir error: {e}"))
}

/// [P1-10] Enforce that ONLY the trusted local `"main"` shell webview may invoke app IPC commands.
/// Child webviews (`wv-*`) hosting external third-party pages are unconditionally rejected.
pub fn ensure_trusted_caller(webview: &Webview) -> Result<(), String> {
    if webview.label() != "main" {
        return Err(format!(
            "Unauthorized IPC caller webview: {}",
            webview.label()
        ));
    }
    Ok(())
}

#[derive(Serialize)]
pub struct OkResponse {
    pub ok: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnResponse {
    pub ok: bool,
    pub id: String,
    pub generation: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FreezeResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_url: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnfreezeResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generation: Option<u64>,
}

#[tauri::command]
pub fn load_workspace(
    webview: Webview,
    app: AppHandle,
    account_id: Option<String>,
) -> Result<LoadWorkspaceResult, String> {
    ensure_trusted_caller(&webview)?;
    let dir = resolve_storage_dir(&app)?;
    Ok(load_workspace_from_dir(&dir, account_id.as_deref()))
}

#[tauri::command]
pub fn save_workspace(
    webview: Webview,
    app: AppHandle,
    account_id: Option<String>,
    data: Value,
) -> Result<OkResponse, String> {
    ensure_trusted_caller(&webview)?;
    let dir = resolve_storage_dir(&app)?;
    if let Err(e) = save_workspace_to_dir(&dir, account_id.as_deref(), &data) {
        log_crash(&dir, "Database Save Error", &e);
        return Err(e);
    }
    Ok(OkResponse { ok: true })
}

#[tauri::command]
pub async fn fetch_forex_calendar(
    webview: Webview,
    forex: State<'_, ForexCacheState>,
    force_refresh: Option<bool>,
) -> Result<Value, String> {
    ensure_trusted_caller(&webview)?;
    Ok(forex.fetch_calendar(force_refresh.unwrap_or(false)).await)
}

#[tauri::command]
pub fn clean_memory(
    webview: Webview,
    app: AppHandle,
    wv_mgr: State<'_, Arc<WebviewManager>>,
) -> Result<CleanMemoryResult, String> {
    ensure_trusted_caller(&webview)?;
    Ok(run_clean_memory(&app, &wv_mgr))
}

#[tauri::command]
pub fn open_external(
    webview: Webview,
    app: AppHandle,
    target_url: String,
) -> Result<OkResponse, String> {
    ensure_trusted_caller(&webview)?;
    let trimmed = target_url.trim();
    let parsed = Url::parse(trimmed).map_err(|e| format!("Invalid URL: {e}"))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("Blocked non-HTTP external URL".to_string());
    }
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|e| format!("open_external failed ({}): {e}", redact_url_for_log(trimmed)))?;
    Ok(OkResponse { ok: true })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn webview_spawn(
    webview: Webview,
    app: AppHandle,
    wv_mgr: State<'_, Arc<WebviewManager>>,
    id: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    zoom_factor: Option<f64>,
    z_order: Option<i32>,
) -> Result<SpawnResponse, String> {
    ensure_trusted_caller(&webview)?;
    let mgr = Arc::clone(&wv_mgr);
    let id_clone = id.clone();
    let generation = tokio::task::spawn_blocking(move || {
        mgr.spawn(&app, &id_clone, &url, x, y, width, height, zoom_factor, z_order)
    })
    .await
    .map_err(|e| format!("webview_spawn task join error: {e}"))??;
    Ok(SpawnResponse {
        ok: true,
        id,
        generation,
    })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn webview_set_bounds(
    webview: Webview,
    app: AppHandle,
    wv_mgr: State<'_, Arc<WebviewManager>>,
    id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
    zoom_factor: Option<f64>,
    z_order: Option<i32>,
    suspend_when_hidden: Option<bool>,
    generation: Option<u64>,
) -> Result<OkResponse, String> {
    ensure_trusted_caller(&webview)?;
    let mgr = Arc::clone(&wv_mgr);
    tokio::task::spawn_blocking(move || {
        mgr.set_bounds(
            &app,
            &id,
            x,
            y,
            width,
            height,
            visible,
            zoom_factor,
            z_order,
            suspend_when_hidden,
            generation,
        )
    })
    .await
    .map_err(|e| format!("webview_set_bounds task join error: {e}"))??;
    Ok(OkResponse { ok: true })
}

#[tauri::command]
pub async fn webview_navigate(
    webview: Webview,
    app: AppHandle,
    wv_mgr: State<'_, Arc<WebviewManager>>,
    id: String,
    url: String,
    generation: Option<u64>,
) -> Result<OkResponse, String> {
    ensure_trusted_caller(&webview)?;
    let mgr = Arc::clone(&wv_mgr);
    tokio::task::spawn_blocking(move || mgr.navigate(&app, &id, &url, generation))
        .await
        .map_err(|e| format!("webview_navigate task join error: {e}"))??;
    Ok(OkResponse { ok: true })
}

#[tauri::command]
pub async fn webview_action(
    webview: Webview,
    app: AppHandle,
    wv_mgr: State<'_, Arc<WebviewManager>>,
    id: String,
    action: String,
    generation: Option<u64>,
) -> Result<OkResponse, String> {
    ensure_trusted_caller(&webview)?;
    let mgr = Arc::clone(&wv_mgr);
    tokio::task::spawn_blocking(move || mgr.action(&app, &id, &action, generation))
        .await
        .map_err(|e| format!("webview_action task join error: {e}"))??;
    Ok(OkResponse { ok: true })
}

#[tauri::command]
pub async fn webview_freeze(
    webview: Webview,
    app: AppHandle,
    wv_mgr: State<'_, Arc<WebviewManager>>,
    id: String,
    generation: Option<u64>,
) -> Result<FreezeResponse, String> {
    ensure_trusted_caller(&webview)?;
    let mgr = Arc::clone(&wv_mgr);
    let last_url = tokio::task::spawn_blocking(move || mgr.freeze(&app, &id, generation))
        .await
        .map_err(|e| format!("webview_freeze task join error: {e}"))??;
    Ok(FreezeResponse { ok: true, last_url })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn webview_unfreeze(
    webview: Webview,
    app: AppHandle,
    wv_mgr: State<'_, Arc<WebviewManager>>,
    id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    zoom_factor: Option<f64>,
    fallback_url: Option<String>,
    z_order: Option<i32>,
) -> Result<UnfreezeResponse, String> {
    ensure_trusted_caller(&webview)?;
    let mgr = Arc::clone(&wv_mgr);
    let resumed = tokio::task::spawn_blocking(move || {
        mgr.unfreeze(
            &app,
            &id,
            x,
            y,
            width,
            height,
            zoom_factor,
            fallback_url.as_deref(),
            z_order,
        )
    })
    .await
    .map_err(|e| format!("webview_unfreeze task join error: {e}"))??;
    let (url, generation) = match resumed {
        Some((u, g)) => (Some(u), Some(g)),
        None => (None, None),
    };
    Ok(UnfreezeResponse {
        ok: url.is_some(),
        url,
        generation,
    })
}

#[tauri::command]
pub async fn webview_close(
    webview: Webview,
    app: AppHandle,
    wv_mgr: State<'_, Arc<WebviewManager>>,
    id: String,
    generation: Option<u64>,
) -> Result<OkResponse, String> {
    ensure_trusted_caller(&webview)?;
    let mgr = Arc::clone(&wv_mgr);
    tokio::task::spawn_blocking(move || mgr.close(&app, &id, generation))
        .await
        .map_err(|e| format!("webview_close task join error: {e}"))??;
    Ok(OkResponse { ok: true })
}
