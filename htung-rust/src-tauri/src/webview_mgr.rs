// OWNED BY: @backend
// Multi-WebView2 Lifecycle Manager, Strict State Machine, Z-Order Sync & Smart RAM Hibernation

use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::webview::{PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl};

static GLOBAL_WEBVIEW_GEN: AtomicU64 = AtomicU64::new(1);

fn next_global_generation() -> u64 {
    GLOBAL_WEBVIEW_GEN.fetch_add(1, Ordering::SeqCst)
}

pub const CHROME_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
pub const FIREFOX_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:135.0) Gecko/20100101 Firefox/135.0";

const MIN_ZOOM: f64 = 0.2;
const MAX_ZOOM: f64 = 5.0;
const ZOOM_EPSILON: f64 = 0.005;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum WebviewPhase {
    Creating,
    Active,
    Hidden,
    Freezing,
    Frozen,
    Resuming,
    Closing,
    Closed,
    Error,
}

#[derive(Debug, Clone)]
struct ManagedWebview {
    label: String,
    last_url: String,
    phase: WebviewPhase,
    generation: u64,
    zoom_factor: f64,
    z_order: i32,
    visible: bool,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WebviewNavigatedEvent {
    pub id: String,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub can_go_back: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub can_go_forward: Option<bool>,
    pub generation: u64,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WebviewLoadingEvent {
    pub id: String,
    pub is_loading: bool,
    pub generation: u64,
}

pub struct WebviewManager {
    entries: Mutex<HashMap<String, ManagedWebview>>,
    persist_dir: PathBuf,
}

/// Deterministic 64-bit FNV-1a hash for collision-free webview labels.
fn fnv1a_64(input: &str) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in input.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

/// On Windows, wry creates WebView2 container HWNDs with `WS_CHILD | WS_CLIPCHILDREN`
/// without `WS_CLIPSIBLINGS`. We add `WS_CLIPSIBLINGS` to all WebView2 containers,
/// `WS_CLIPCHILDREN` to the parent Tauri window, keep `"main"` at `HWND_BOTTOM`,
/// and order visible child webviews cleanly according to React `z_order`.
#[cfg(windows)]
fn apply_webview_hwnd_zorder_relative(
    wv: &tauri::Webview,
    insert_after: isize,
    main_top_hwnd: Option<isize>,
) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetParent, GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_STYLE, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, WS_CLIPCHILDREN, WS_CLIPSIBLINGS,
    };

    let _ = wv.with_webview(move |platform_wv| unsafe {
        let controller = platform_wv.controller();
        let mut raw_hwnd = Default::default();
        if controller.ParentWindow(&mut raw_hwnd).is_ok() {
            let hwnd = raw_hwnd.0 as HWND;
            if hwnd.is_null() {
                return;
            }
            // Never alter Z-order of the top-level main Tauri window itself!
            if let Some(top) = main_top_hwnd {
                if (hwnd as isize) == top {
                    return;
                }
            }
            let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
            if (style & (WS_CLIPSIBLINGS as isize)) == 0 {
                SetWindowLongPtrW(hwnd, GWL_STYLE, style | (WS_CLIPSIBLINGS as isize));
            }
            let parent = GetParent(hwnd);
            if !parent.is_null() {
                let pstyle = GetWindowLongPtrW(parent, GWL_STYLE);
                if (pstyle & (WS_CLIPCHILDREN as isize)) == 0 {
                    SetWindowLongPtrW(parent, GWL_STYLE, pstyle | (WS_CLIPCHILDREN as isize));
                }
            }
            let _ = SetWindowPos(
                hwnd,
                insert_after as HWND,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    });
}

#[cfg(windows)]
fn emit_navigated_with_caps(
    app: &AppHandle,
    wv_label: &str,
    id: String,
    url: String,
    generation: u64,
) {
    let app_clone = app.clone();
    if let Some(wv) = app.get_webview(wv_label) {
        let id_c = id.clone();
        let url_c = url.clone();
        let dispatch_res = wv.with_webview(move |platform_wv| unsafe {
            let mut back = None;
            let mut fwd = None;
            if let Ok(core) = platform_wv.controller().CoreWebView2() {
                let mut b = windows_sys::Win32::Foundation::FALSE;
                if core.CanGoBack(&mut *(std::ptr::addr_of_mut!(b) as *mut _)).is_ok() {
                    back = Some(b != 0);
                }
                let mut f = windows_sys::Win32::Foundation::FALSE;
                if core
                    .CanGoForward(&mut *(std::ptr::addr_of_mut!(f) as *mut _))
                    .is_ok()
                {
                    fwd = Some(f != 0);
                }
            }
            let _ = app_clone.emit(
                "webview:navigated",
                WebviewNavigatedEvent {
                    id: id_c,
                    url: url_c,
                    can_go_back: back,
                    can_go_forward: fwd,
                    generation,
                },
            );
        });
        if dispatch_res.is_ok() {
            return;
        }
    }
    let _ = app.emit(
        "webview:navigated",
        WebviewNavigatedEvent {
            id,
            url,
            can_go_back: None,
            can_go_forward: None,
            generation,
        },
    );
}

#[cfg(not(windows))]
fn emit_navigated_with_caps(
    app: &AppHandle,
    _wv_label: &str,
    id: String,
    url: String,
    generation: u64,
) {
    let _ = app.emit(
        "webview:navigated",
        WebviewNavigatedEvent {
            id,
            url,
            can_go_back: None,
            can_go_forward: None,
            generation,
        },
    );
}

#[cfg(windows)]
fn try_suspend_webview(wv: &tauri::Webview, suspend: bool) {
    let _ = wv.with_webview(move |platform_wv| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_3;
        use webview2_com::TrySuspendCompletedHandler;
        use windows_core::Interface;
        if let Ok(core) = platform_wv.controller().CoreWebView2() {
            if let Ok(core3) = core.cast::<ICoreWebView2_3>() {
                if suspend {
                    let handler = TrySuspendCompletedHandler::create(Box::new(|_hr, _ok| Ok(())));
                    let _ = core3.TrySuspend(&handler);
                } else {
                    let _ = core3.Resume();
                }
            }
        }
    });
}

#[cfg(not(windows))]
fn try_suspend_webview(_wv: &tauri::Webview, _suspend: bool) {}

#[cfg(windows)]
fn get_main_top_hwnd(app: &AppHandle) -> Option<isize> {
    app.get_window("main")
        .and_then(|w| w.hwnd().ok())
        .map(|h| h.0 as isize)
}

#[cfg(not(windows))]
fn get_main_top_hwnd(_app: &AppHandle) -> Option<isize> {
    None
}

pub fn configure_main_webview_zorder(main_wv: &tauri::Webview) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::HWND_BOTTOM;
        let top = main_wv.window().hwnd().ok().map(|h| h.0 as isize);
        apply_webview_hwnd_zorder_relative(main_wv, HWND_BOTTOM as isize, top);
    }
    #[cfg(not(windows))]
    {
        let _ = main_wv;
    }
}

/// Redact query parameters and fragments from URLs before writing to crash logs.
pub fn redact_url_for_log(url: &str) -> String {
    match Url::parse(url) {
        Ok(mut parsed) => {
            if parsed.query().is_some() {
                parsed.set_query(Some("REDACTED"));
            }
            if parsed.fragment().is_some() {
                parsed.set_fragment(None);
            }
            parsed.to_string()
        }
        Err(_) => "[invalid-url]".to_string(),
    }
}

impl WebviewManager {
    pub fn new(local_data_dir: PathBuf) -> Self {
        let _ = std::fs::create_dir_all(&local_data_dir);
        Self {
            entries: Mutex::new(HashMap::new()),
            persist_dir: local_data_dir,
        }
    }

    pub fn persist_dir(&self) -> &Path {
        &self.persist_dir
    }

    /// Collision-free deterministic base label for any window ID.
    pub fn label_for(id: &str) -> String {
        let prefix: String = id
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .take(28)
            .collect();
        let hash = fnv1a_64(id);
        format!("wv-{prefix}-{hash:016x}")
    }

    /// Globally unique, non-reusable OS webview label pinned to a monotonic generation token (R2-4).
    /// Prevents late close/freeze/reap from an older mount or profile from ever colliding with a newer handle.
    pub fn label_for_generation(id: &str, generation: u64) -> String {
        let prefix: String = id
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .take(18)
            .collect();
        let hash = fnv1a_64(id);
        format!("wv-{prefix}-{hash:012x}-g{generation}")
    }

    /// [QA-04] Case-insensitive blocklist for rogue Web3/OAuth hidden widget redirects.
    pub fn is_blocked_url(url: &str) -> bool {
        let lower = url.to_ascii_lowercase();
        (lower.contains("auth.privy.io") && lower.contains("embedded-wallets"))
            || lower.contains("contacts.google.com/widget")
            || (lower.contains("accounts.google.com") && lower.contains("signin/rejected"))
    }

    /// [QA-01 & QA-04] Parse and validate URL: allow only http/https and reject blocked URLs.
    pub fn parse_safe_http_url(url: &str) -> Result<Url, String> {
        let trimmed = url.trim();
        if Self::is_blocked_url(trimmed) {
            return Err("Blocked unsafe widget/OAuth URL".to_string());
        }
        let parsed = Url::parse(trimmed).map_err(|e| format!("Invalid URL: {e}"))?;
        if parsed.scheme() != "http" && parsed.scheme() != "https" {
            return Err(format!("Blocked non-HTTP scheme: {}", parsed.scheme()));
        }
        if Self::is_blocked_url(parsed.as_str()) {
            return Err("Blocked unsafe widget/OAuth URL".to_string());
        }
        Ok(parsed)
    }

    /// [QA-04] Case-insensitive User-Agent selection for Google OAuth flows.
    pub fn pick_user_agent(url: &str) -> &'static str {
        let lower = url.to_ascii_lowercase();
        if lower.contains("accounts.google.com")
            || lower.contains("oauth2.googleapis.com")
            || lower.contains("coinglass.com/google_auth")
            || lower.contains("tradingview.com/accounts/google")
        {
            FIREFOX_USER_AGENT
        } else {
            CHROME_USER_AGENT
        }
    }

    /// [QA-07] Clamp zoom_factor to safe WebView2 range (0.2..=5.0), ignoring NaN/Inf/<=0.
    pub fn sanitize_zoom(zoom_factor: Option<f64>) -> Option<f64> {
        zoom_factor.and_then(|z| {
            if z.is_finite() && z > 0.0 {
                Some(z.clamp(MIN_ZOOM, MAX_ZOOM))
            } else {
                None
            }
        })
    }

    fn validate_bounds(x: f64, y: f64, width: f64, height: f64) -> Result<(), String> {
        if !(x.is_finite() && y.is_finite() && width.is_finite() && height.is_finite()) {
            return Err("Non-finite webview bounds".to_string());
        }
        Ok(())
    }

    /// Synchronize Win32 Z-order across `"main"` (always bottom) and all visible child webviews
    /// sorted strictly by React `z_order` (lowest -> highest).
    fn sync_z_order(&self, app: &AppHandle) {
        #[cfg(windows)]
        {
            use windows_sys::Win32::UI::WindowsAndMessaging::{HWND_BOTTOM, HWND_TOP};
            let top_hwnd = get_main_top_hwnd(app);
            if let Some(main_wv) = app.get_webview("main") {
                apply_webview_hwnd_zorder_relative(&main_wv, HWND_BOTTOM as isize, top_hwnd);
            }

            let mut visible_labels: Vec<(i32, String)> = match self.entries.lock() {
                Ok(map) => map
                    .values()
                    .filter(|m| m.visible && matches!(m.phase, WebviewPhase::Active))
                    .map(|m| (m.z_order, m.label.clone()))
                    .collect(),
                Err(_) => return,
            };
            // Ascending z_order: putting each at HWND_TOP in ascending order places highest z_order topmost.
            visible_labels.sort_by_key(|(z, _)| *z);
            for (_z, label) in visible_labels {
                if let Some(wv) = app.get_webview(&label) {
                    apply_webview_hwnd_zorder_relative(&wv, HWND_TOP as isize, top_hwnd);
                }
            }
        }
        #[cfg(not(windows))]
        {
            let _ = app;
        }
    }

    /// [QA-02] Keep entries[id].last_url synchronized whenever on_navigation fires.
    pub fn record_navigated_url(&self, id: &str, generation: u64, url: &str) {
        if let Ok(mut map) = self.entries.lock() {
            if let Some(meta) = map.get_mut(id) {
                if meta.generation == generation
                    && !matches!(meta.phase, WebviewPhase::Closing | WebviewPhase::Closed)
                {
                    meta.last_url = url.to_string();
                }
            }
        }
    }

    pub fn active_handle_count(&self) -> usize {
        self.entries
            .lock()
            .map(|m| {
                m.values()
                    .filter(|e| matches!(e.phase, WebviewPhase::Active | WebviewPhase::Hidden))
                    .count()
            })
            .unwrap_or(0)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn spawn(
        &self,
        app: &AppHandle,
        id: &str,
        url: &str,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        zoom_factor: Option<f64>,
        z_order: Option<i32>,
    ) -> Result<u64, String> {
        Self::validate_bounds(x, y, width, height)?;
        let parsed = Self::parse_safe_http_url(url)?;
        let safe_zoom = Self::sanitize_zoom(zoom_factor);
        let normalized_url = parsed.to_string();
        let target_z = z_order.unwrap_or(1);

        // Allocate a globally monotonic non-reusable generation & unique per-generation label (R2-4)
        let my_gen = next_global_generation();
        let label = Self::label_for_generation(id, my_gen);

        let previous_label: Option<String> = {
            let mut map = self.entries.lock().map_err(|_| "webview lock poisoned")?;
            let prev_lbl = map.get(id).map(|e| e.label.clone());
            map.insert(
                id.to_string(),
                ManagedWebview {
                    label: label.clone(),
                    last_url: normalized_url.clone(),
                    phase: WebviewPhase::Creating,
                    generation: my_gen,
                    zoom_factor: safe_zoom.unwrap_or(1.0),
                    z_order: target_z,
                    visible: true,
                },
            );
            prev_lbl
        };

        // Close any superseded OS handle for this logical id so callbacks never leak stale generations
        if let Some(old_lbl) = previous_label {
            if old_lbl != label {
                if let Some(old_wv) = app.get_webview(&old_lbl) {
                    let _ = old_wv.close();
                }
            }
        }

        // Reuse check (defensive; unique per-generation labels won't collide)
        if let Some(existing) = app.get_webview(&label) {
            let needs_nav = match existing.url() {
                Ok(curr) => curr.as_str() != parsed.as_str(),
                Err(_) => true,
            };
            if needs_nav {
                existing
                    .navigate(parsed.clone())
                    .map_err(|e| format!("reuse navigate failed: {e}"))?;
            }
            existing
                .set_position(LogicalPosition::new(x, y))
                .map_err(|e| format!("set_position failed: {e}"))?;
            existing
                .set_size(LogicalSize::new(width.max(1.0), height.max(1.0)))
                .map_err(|e| format!("set_size failed: {e}"))?;
            try_suspend_webview(&existing, false);
            existing
                .show()
                .map_err(|e| format!("show failed: {e}"))?;
            if let Some(z) = safe_zoom {
                let _ = existing.set_zoom(z);
            }
            let still_valid = {
                let mut map = self.entries.lock().map_err(|_| "webview lock poisoned")?;
                if let Some(meta) = map.get_mut(id) {
                    if meta.generation == my_gen && meta.phase == WebviewPhase::Creating {
                        meta.phase = WebviewPhase::Active;
                        meta.visible = true;
                        true
                    } else {
                        false
                    }
                } else {
                    false
                }
            };
            if !still_valid {
                let _ = existing.close();
                return Err("Webview closed or superseded during reuse".to_string());
            }
            self.sync_z_order(app);
            return Ok(my_gen);
        }

        let main_window = app
            .get_window("main")
            .ok_or_else(|| "Main window not found".to_string())?;

        let nav_app = app.clone();
        let nav_id = id.to_string();
        let nav_label = label.clone();
        let load_app = app.clone();
        let load_id = id.to_string();
        let load_label = label.clone();

        // Share the default local WebView2 environment with `"main"` so Windows runs ONE Browser/GPU engine
        let builder = WebviewBuilder::new(label.clone(), WebviewUrl::External(parsed))
            .user_agent(Self::pick_user_agent(&normalized_url))
            .on_navigation(move |target_url| {
                let s = target_url.as_str();
                if target_url.scheme() != "http" && target_url.scheme() != "https" {
                    // Allow internal WebView2 init / TradingView blob frames; block file:/javascript:/data:
                    return s == "about:blank" || target_url.scheme() == "blob";
                }
                if Self::is_blocked_url(s) {
                    return false;
                }
                if let Some(mgr) = nav_app.try_state::<Arc<WebviewManager>>() {
                    mgr.record_navigated_url(&nav_id, my_gen, s);
                }
                emit_navigated_with_caps(&nav_app, &nav_label, nav_id.clone(), s.to_string(), my_gen);
                true
            })
            .on_page_load(move |_wv, payload| {
                let is_loading = matches!(payload.event(), PageLoadEvent::Started);
                let _ = load_app.emit(
                    "webview:loading",
                    WebviewLoadingEvent {
                        id: load_id.clone(),
                        is_loading,
                        generation: my_gen,
                    },
                );
                if !is_loading {
                    if let Some(wv) = load_app.get_webview(&load_label) {
                        if let Ok(curr_url) = wv.url() {
                            let u = curr_url.to_string();
                            if curr_url.scheme() == "http" || curr_url.scheme() == "https" {
                                if let Some(mgr) = load_app.try_state::<Arc<WebviewManager>>() {
                                    mgr.record_navigated_url(&load_id, my_gen, &u);
                                }
                                emit_navigated_with_caps(&load_app, &load_label, load_id.clone(), u, my_gen);
                            }
                        }
                    }
                }
            });

        let child = match main_window.add_child(
            builder,
            LogicalPosition::new(x, y),
            LogicalSize::new(width.max(1.0), height.max(1.0)),
        ) {
            Ok(c) => c,
            Err(e) => {
                if let Ok(mut map) = self.entries.lock() {
                    if let Some(meta) = map.get_mut(id) {
                        if meta.generation == my_gen {
                            meta.phase = WebviewPhase::Error;
                        }
                    }
                }
                return Err(format!("add_child failed: {e}"));
            }
        };

        // Late-close / race guard: if close/freeze happened while add_child was creating, destroy immediately!
        let commit_ok = {
            let mut map = self.entries.lock().map_err(|_| "webview lock poisoned")?;
            if let Some(meta) = map.get_mut(id) {
                if meta.generation == my_gen && meta.phase == WebviewPhase::Creating {
                    meta.phase = WebviewPhase::Active;
                    meta.visible = true;
                    true
                } else {
                    false
                }
            } else {
                false
            }
        };

        if !commit_ok {
            let _ = child.close();
            return Err("Webview closed or frozen before spawn completed".to_string());
        }

        let z = safe_zoom.unwrap_or(1.0);
        if (z - 1.0).abs() > ZOOM_EPSILON {
            let _ = child.set_zoom(z);
        }

        self.sync_z_order(app);
        Ok(my_gen)
    }

    /// Resolve the active OS label for `(id, expected_generation)`.
    /// Strictly rejects stale generation tokens so older mounts/profiles cannot mutate a newer handle.
    fn resolve_label_checked(&self, id: &str, expected_generation: Option<u64>) -> Result<(String, u64), String> {
        let map = self.entries.lock().map_err(|_| "webview lock poisoned")?;
        let meta = map
            .get(id)
            .ok_or_else(|| format!("Webview entry not found for id={id}"))?;
        if let Some(exp) = expected_generation {
            if meta.generation != exp {
                return Err(format!(
                    "Stale webview generation for id={id} (expected={exp}, current={})",
                    meta.generation
                ));
            }
        }
        Ok((meta.label.clone(), meta.generation))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn set_bounds(
        &self,
        app: &AppHandle,
        id: &str,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        visible: bool,
        zoom_factor: Option<f64>,
        z_order: Option<i32>,
        suspend_when_hidden: Option<bool>,
        expected_generation: Option<u64>,
    ) -> Result<(), String> {
        Self::validate_bounds(x, y, width, height)?;
        let safe_zoom = Self::sanitize_zoom(zoom_factor);
        let (label, active_gen) = self.resolve_label_checked(id, expected_generation)?;

        let wv = app
            .get_webview(&label)
            .ok_or_else(|| format!("Webview handle not found for id={id} (gen={active_gen})"))?;

        let mut z_changed = false;
        let mut vis_changed = false;

        if visible && width > 2.0 && height > 2.0 {
            try_suspend_webview(&wv, false);
            wv.set_position(LogicalPosition::new(x, y))
                .map_err(|e| format!("set_position failed: {e}"))?;
            wv.set_size(LogicalSize::new(width, height))
                .map_err(|e| format!("set_size failed: {e}"))?;
            wv.show().map_err(|e| format!("show failed: {e}"))?;

            if let Some(z) = safe_zoom {
                let should_update = if let Ok(mut map) = self.entries.lock() {
                    if let Some(meta) = map.get_mut(id) {
                        if meta.generation != active_gen {
                            return Err("Webview superseded during set_bounds".to_string());
                        }
                        if let Some(zo) = z_order {
                            if meta.z_order != zo {
                                meta.z_order = zo;
                                z_changed = true;
                            }
                        }
                        if !meta.visible || meta.phase != WebviewPhase::Active {
                            meta.visible = true;
                            meta.phase = WebviewPhase::Active;
                            vis_changed = true;
                        }
                        if (meta.zoom_factor - z).abs() > ZOOM_EPSILON {
                            meta.zoom_factor = z;
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    }
                } else {
                    false
                };
                if should_update {
                    let _ = wv.set_zoom(z);
                }
            } else if let Ok(mut map) = self.entries.lock() {
                if let Some(meta) = map.get_mut(id) {
                    if meta.generation != active_gen {
                        return Err("Webview superseded during set_bounds".to_string());
                    }
                    if let Some(zo) = z_order {
                        if meta.z_order != zo {
                            meta.z_order = zo;
                            z_changed = true;
                        }
                    }
                    if !meta.visible || meta.phase != WebviewPhase::Active {
                        meta.visible = true;
                        meta.phase = WebviewPhase::Active;
                        vis_changed = true;
                    }
                }
            }

            if z_changed || vis_changed {
                self.sync_z_order(app);
            }
        } else {
            wv.hide().map_err(|e| format!("hide failed: {e}"))?;
            if suspend_when_hidden.unwrap_or(false) {
                try_suspend_webview(&wv, true);
            }
            if let Ok(mut map) = self.entries.lock() {
                if let Some(meta) = map.get_mut(id) {
                    if meta.generation == active_gen {
                        meta.visible = false;
                        if meta.phase == WebviewPhase::Active {
                            meta.phase = WebviewPhase::Hidden;
                        }
                    }
                }
            }
        }
        Ok(())
    }

    pub fn navigate(
        &self,
        app: &AppHandle,
        id: &str,
        url: &str,
        expected_generation: Option<u64>,
    ) -> Result<(), String> {
        let parsed = Self::parse_safe_http_url(url)?;
        let (label, active_gen) = self.resolve_label_checked(id, expected_generation)?;
        let wv = app
            .get_webview(&label)
            .ok_or_else(|| format!("Webview handle not found for id={id}"))?;
        wv.navigate(parsed.clone())
            .map_err(|e| format!("navigate failed: {e}"))?;
        if let Ok(mut map) = self.entries.lock() {
            if let Some(meta) = map.get_mut(id) {
                if meta.generation == active_gen {
                    meta.last_url = parsed.to_string();
                }
            }
        }
        Ok(())
    }

    pub fn action(
        &self,
        app: &AppHandle,
        id: &str,
        action: &str,
        expected_generation: Option<u64>,
    ) -> Result<(), String> {
        // [QA-09] Validate action BEFORE webview lookup so bogus actions always error
        let js = match action {
            "back" => "window.history.back()",
            "forward" => "window.history.forward()",
            "reload" => "window.location.reload()",
            "stop" => "window.stop()",
            _ => return Err(format!("Unsupported action: {action}")),
        };
        let (label, _active_gen) = self.resolve_label_checked(id, expected_generation)?;
        let wv = app
            .get_webview(&label)
            .ok_or_else(|| format!("Webview handle not found for id={id}"))?;
        wv.eval(js).map_err(|e| format!("eval failed: {e}"))?;
        Ok(())
    }

    /// Smart RAM Hibernation: destroys the native child WebView2 process while remembering its URL.
    pub fn freeze(
        &self,
        app: &AppHandle,
        id: &str,
        expected_generation: Option<u64>,
    ) -> Result<Option<String>, String> {
        let freeze_gen = next_global_generation();
        let target_label: Option<String> = {
            let mut map = self.entries.lock().map_err(|_| "webview lock poisoned")?;
            if let Some(meta) = map.get_mut(id) {
                if let Some(exp) = expected_generation {
                    if meta.generation != exp {
                        return Ok(None);
                    }
                }
                let lbl = meta.label.clone();
                meta.generation = freeze_gen;
                meta.phase = WebviewPhase::Freezing;
                meta.visible = false;
                Some(lbl)
            } else {
                None
            }
        };

        let mut last_url = None;
        if let Some(label) = target_label {
            if let Some(wv) = app.get_webview(&label) {
                if let Ok(curr) = wv.url() {
                    if curr.scheme() == "http" || curr.scheme() == "https" {
                        last_url = Some(curr.to_string());
                    }
                }
                wv.close().map_err(|e| format!("freeze close failed: {e}"))?;
            }
        }

        if let Ok(mut map) = self.entries.lock() {
            if let Some(meta) = map.get_mut(id) {
                if meta.generation == freeze_gen {
                    meta.phase = WebviewPhase::Frozen;
                    if let Some(ref u) = last_url {
                        meta.last_url = u.clone();
                    } else {
                        last_url = Some(meta.last_url.clone());
                    }
                }
            }
        }

        Ok(last_url)
    }

    /// [QA-03 & R2-4] Unfreeze a hibernated webview, returning `(url, new_generation)`.
    #[allow(clippy::too_many_arguments)]
    pub fn unfreeze(
        &self,
        app: &AppHandle,
        id: &str,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        zoom_factor: Option<f64>,
        fallback_url: Option<&str>,
        z_order: Option<i32>,
    ) -> Result<Option<(String, u64)>, String> {
        let target = {
            let mut map = self.entries.lock().map_err(|_| "lock poisoned")?;
            if let Some(m) = map.get_mut(id) {
                m.phase = WebviewPhase::Resuming;
                Some((m.last_url.clone(), m.zoom_factor, m.z_order))
            } else {
                None
            }
        };

        if let Some((url, saved_zoom, saved_z)) = target {
            let new_gen = self.spawn(
                app,
                id,
                &url,
                x,
                y,
                width,
                height,
                zoom_factor.or(Some(saved_zoom)),
                z_order.or(Some(saved_z)),
            )?;
            Ok(Some((url, new_gen)))
        } else if let Some(fb) = fallback_url {
            let new_gen = self.spawn(app, id, fb, x, y, width, height, zoom_factor, z_order)?;
            Ok(Some((fb.to_string(), new_gen)))
        } else {
            Ok(None)
        }
    }

    /// Generation-pinned close (R2-4):
    /// Stale close from an older profile/mount ONLY closes the stale OS label and NEVER touches a newer handle.
    pub fn close(
        &self,
        app: &AppHandle,
        id: &str,
        expected_generation: Option<u64>,
    ) -> Result<(), String> {
        let close_gen = next_global_generation();

        enum CloseTarget {
            Current { label: String },
            StaleOnly { label: String },
            Missing,
        }

        let target = {
            let mut map = self.entries.lock().map_err(|_| "webview lock poisoned")?;
            match map.get_mut(id) {
                Some(meta) => {
                    if let Some(exp) = expected_generation {
                        if meta.generation != exp {
                            CloseTarget::StaleOnly {
                                label: Self::label_for_generation(id, exp),
                            }
                        } else {
                            let lbl = meta.label.clone();
                            meta.generation = close_gen;
                            meta.phase = WebviewPhase::Closing;
                            meta.visible = false;
                            CloseTarget::Current { label: lbl }
                        }
                    } else {
                        let lbl = meta.label.clone();
                        meta.generation = close_gen;
                        meta.phase = WebviewPhase::Closing;
                        meta.visible = false;
                        CloseTarget::Current { label: lbl }
                    }
                }
                None => {
                    if let Some(exp) = expected_generation {
                        CloseTarget::StaleOnly {
                            label: Self::label_for_generation(id, exp),
                        }
                    } else {
                        CloseTarget::Missing
                    }
                }
            }
        };

        match target {
            CloseTarget::Missing => Ok(()),
            CloseTarget::StaleOnly { label } => {
                if let Some(wv) = app.get_webview(&label) {
                    wv.close()
                        .map_err(|e| format!("stale webview close failed: {e}"))?;
                }
                Ok(())
            }
            CloseTarget::Current { label } => {
                if let Some(wv) = app.get_webview(&label) {
                    if let Err(e) = wv.close() {
                        if let Ok(mut map) = self.entries.lock() {
                            if let Some(meta) = map.get_mut(id) {
                                if meta.generation == close_gen {
                                    meta.phase = WebviewPhase::Error;
                                }
                            }
                        }
                        return Err(format!("webview close failed: {e}"));
                    }
                }

                if let Ok(mut map) = self.entries.lock() {
                    if let Some(meta) = map.get(id) {
                        if meta.generation == close_gen {
                            map.remove(id);
                        }
                    }
                }
                Ok(())
            }
        }
    }

    /// Race-free reaper (R2-4): atomically claims Frozen entries under lock before closing their unique OS labels.
    pub fn reap_frozen_webviews(&self, app: &AppHandle) -> usize {
        let claimed: Vec<(String, String, u64)> = match self.entries.lock() {
            Ok(mut map) => {
                let mut out = Vec::new();
                for (id, meta) in map.iter_mut() {
                    if meta.phase == WebviewPhase::Frozen {
                        let reap_gen = next_global_generation();
                        let old_label = meta.label.clone();
                        meta.phase = WebviewPhase::Closing;
                        meta.generation = reap_gen;
                        out.push((id.clone(), old_label, reap_gen));
                    }
                }
                out
            }
            Err(_) => Vec::new(),
        };

        let mut count = 0;
        for (id, old_label, reap_gen) in claimed {
            let mut closed_ok = true;
            if let Some(wv) = app.get_webview(&old_label) {
                if wv.close().is_ok() {
                    count += 1;
                } else {
                    closed_ok = false;
                }
            }
            if let Ok(mut map) = self.entries.lock() {
                if let Some(meta) = map.get_mut(&id) {
                    if meta.generation == reap_gen {
                        meta.phase = if closed_ok {
                            WebviewPhase::Frozen
                        } else {
                            WebviewPhase::Error
                        };
                    }
                }
            }
        }
        count
    }

    /// Close all tracked child webviews cleanly during application shutdown.
    pub fn close_all(&self, app: &AppHandle) {
        let labels: Vec<String> = match self.entries.lock() {
            Ok(mut map) => {
                let out = map.values().map(|m| m.label.clone()).collect();
                map.clear();
                out
            }
            Err(_) => Vec::new(),
        };
        for label in labels {
            if let Some(wv) = app.get_webview(&label) {
                let _ = wv.close();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_non_http_and_case_insensitive_rogue_urls() {
        assert!(WebviewManager::parse_safe_http_url("https://www.coinglass.com").is_ok());
        assert!(WebviewManager::parse_safe_http_url("http://localhost:3000").is_ok());
        assert!(WebviewManager::parse_safe_http_url("file:///C:/Windows/System32/cmd.exe").is_err());
        assert!(WebviewManager::parse_safe_http_url("javascript:alert(1)").is_err());
        assert!(WebviewManager::parse_safe_http_url("data:text/html,<script>alert(1)</script>").is_err());
        assert!(WebviewManager::parse_safe_http_url(
            "https://AUTH.PRIVY.IO/EMBEDDED-WALLETS/frame"
        )
        .is_err());
        assert!(WebviewManager::parse_safe_http_url(
            "https://CONTACTS.GOOGLE.COM/WIDGET/hovercard"
        )
        .is_err());
        assert!(WebviewManager::parse_safe_http_url(
            "https://Accounts.Google.com/v3/SignIn/Rejected"
        )
        .is_err());
    }

    #[test]
    fn picks_user_agent_case_insensitively() {
        assert_eq!(
            WebviewManager::pick_user_agent("https://ACCOUNTS.GOOGLE.COM/o/oauth2/v2/auth"),
            FIREFOX_USER_AGENT
        );
        assert_eq!(
            WebviewManager::pick_user_agent("https://www.CoinGlass.com/Google_Auth/callback"),
            FIREFOX_USER_AGENT
        );
        assert_eq!(
            WebviewManager::pick_user_agent("https://vn.tradingview.com/chart/"),
            CHROME_USER_AGENT
        );
    }

    #[test]
    fn sanitizes_zoom_factor() {
        assert_eq!(WebviewManager::sanitize_zoom(Some(f64::NAN)), None);
        assert_eq!(WebviewManager::sanitize_zoom(Some(f64::INFINITY)), None);
        assert_eq!(WebviewManager::sanitize_zoom(Some(-1.0)), None);
        assert_eq!(WebviewManager::sanitize_zoom(Some(0.05)), Some(0.2));
        assert_eq!(WebviewManager::sanitize_zoom(Some(99.0)), Some(5.0));
        assert_eq!(WebviewManager::sanitize_zoom(Some(1.25)), Some(1.25));
    }

    #[test]
    fn labels_never_collide_for_special_chars_or_long_ids() {
        assert_ne!(WebviewManager::label_for("a.b"), WebviewManager::label_for("a_b"));
        assert_ne!(WebviewManager::label_for("a/b"), WebviewManager::label_for("a-b"));
        let long_a = format!("{}A", "x".repeat(80));
        let long_b = format!("{}B", "x".repeat(80));
        assert_ne!(
            WebviewManager::label_for(&long_a),
            WebviewManager::label_for(&long_b)
        );
    }

    #[test]
    fn redacts_sensitive_query_and_fragment_for_logs() {
        let redacted = redact_url_for_log("https://example.com/auth?token=secret123#access_token=abc");
        assert!(!redacted.contains("secret123"));
        assert!(!redacted.contains("access_token"));
        assert!(redacted.contains("https://example.com/auth"));
    }

    #[test]
    fn global_generations_are_monotonic_and_generation_labels_never_collide() {
        let g1 = next_global_generation();
        let g2 = next_global_generation();
        let g3 = next_global_generation();
        assert!(g2 > g1 && g3 > g2);
        // Same logical window ID (e.g. preset "1" across Profile A -> Profile B) gets distinct OS labels
        assert_ne!(
            WebviewManager::label_for_generation("1", g1),
            WebviewManager::label_for_generation("1", g2)
        );
    }

    #[test]
    fn resolve_label_checked_rejects_stale_generation_tokens() {
        let tmp = std::env::temp_dir().join(format!("htung_wv_mgr_test_{}", std::process::id()));
        let mgr = WebviewManager::new(tmp.clone());
        let g_old = next_global_generation();
        let g_new = next_global_generation();
        {
            let mut map = mgr.entries.lock().unwrap();
            map.insert(
                "1".to_string(),
                ManagedWebview {
                    label: WebviewManager::label_for_generation("1", g_new),
                    last_url: "https://example.com/".to_string(),
                    phase: WebviewPhase::Active,
                    generation: g_new,
                    zoom_factor: 1.0,
                    z_order: 1,
                    visible: true,
                },
            );
        }

        // Stale generation from previous profile/mount MUST be rejected
        assert!(mgr.resolve_label_checked("1", Some(g_old)).is_err());
        // Current generation resolves exact OS label
        let (lbl, gen) = mgr.resolve_label_checked("1", Some(g_new)).expect("matching generation");
        assert_eq!(gen, g_new);
        assert_eq!(lbl, WebviewManager::label_for_generation("1", g_new));
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
