// OWNED BY: @backend
// Async Forex Economic Calendar Fetcher with Single-Flight Lock, 60s TTL, Schema Sanitization & Honest Stale Metadata (P2-13)

use serde_json::{json, Value};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::{Mutex, RwLock};

const CALENDAR_URL: &str = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const CALENDAR_SOURCE: &str = "ForexFactory.com";
const CACHE_TTL: Duration = Duration::from_secs(60);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Validate raw JSON array from feed: drop malformed records lacking valid non-empty string
/// `title`, `country`, `date` so malformed upstream items never crash the UI.
pub fn sanitize_raw_events(raw: &Value) -> Result<(Vec<Value>, usize), String> {
    let arr = raw
        .as_array()
        .ok_or_else(|| "Unexpected calendar payload (expected array)".to_string())?;
    let mut valid = Vec::with_capacity(arr.len());
    let mut dropped = 0usize;

    for item in arr {
        let Some(obj) = item.as_object() else {
            dropped += 1;
            continue;
        };
        let title = obj
            .get("title")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        let country = obj
            .get("country")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        let date = obj
            .get("date")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");

        if title.is_empty() || country.is_empty() || date.is_empty() {
            dropped += 1;
            continue;
        }

        let impact = obj
            .get("impact")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Non-Economic");
        let forecast = obj
            .get("forecast")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        let previous = obj
            .get("previous")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        let explicit_all_day = obj
            .get("allDay")
            .and_then(|v| v.as_bool())
            .or_else(|| obj.get("all_day").and_then(|v| v.as_bool()))
            .unwrap_or(false);

        valid.push(json!({
            "title": title,
            "country": country,
            "date": date,
            "impact": impact,
            "forecast": forecast,
            "previous": previous,
            "allDay": explicit_all_day,
        }));
    }

    Ok((valid, dropped))
}

struct CachedCalendar {
    events: Vec<Value>,
    dropped_count: usize,
    fetched_at: Instant,
    cached_at_ms: u64,
}

pub struct ForexCacheState {
    client: reqwest::Client,
    cache: RwLock<Option<CachedCalendar>>,
    /// Single-flight lock so concurrent requests share one upstream fetch instead of stampeding.
    fetch_lock: Mutex<()>,
}

impl ForexCacheState {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .user_agent("HTUNG-Desktop/1.0 (Windows NT 10.0; Win64; x64)")
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            client,
            cache: RwLock::new(None),
            fetch_lock: Mutex::new(()),
        }
    }

    fn build_envelope(
        events: &[Value],
        dropped_count: usize,
        fetched_at_ms: Option<u64>,
        cached_at_ms: Option<u64>,
        stale: bool,
        error: Option<&str>,
    ) -> Value {
        let mut obj = serde_json::Map::new();
        obj.insert("events".into(), Value::Array(events.to_vec()));
        obj.insert(
            "fetchedAt".into(),
            fetched_at_ms.map(Value::from).unwrap_or(Value::Null),
        );
        obj.insert(
            "cachedAt".into(),
            cached_at_ms.map(Value::from).unwrap_or(Value::Null),
        );
        obj.insert("stale".into(), Value::Bool(stale));
        obj.insert("source".into(), Value::String(CALENDAR_SOURCE.to_string()));
        obj.insert("droppedCount".into(), Value::from(dropped_count));
        if let Some(err) = error {
            obj.insert("error".into(), Value::String(err.to_string()));
        }
        Value::Object(obj)
    }

    pub async fn fetch_calendar(&self, force_refresh: bool) -> Value {
        // Fast path: return fresh cached data if still within 60s TTL and not forcing refresh
        if !force_refresh {
            let guard = self.cache.read().await;
            if let Some(entry) = guard.as_ref() {
                if entry.fetched_at.elapsed() < CACHE_TTL {
                    return Self::build_envelope(
                        &entry.events,
                        entry.dropped_count,
                        Some(entry.cached_at_ms),
                        Some(entry.cached_at_ms),
                        false,
                        None,
                    );
                }
            }
        }

        // Single-flight guard: only one task hits upstream at a time
        let _flight = self.fetch_lock.lock().await;

        // Re-check cache after acquiring single-flight lock (another task may have just refreshed)
        if !force_refresh {
            let guard = self.cache.read().await;
            if let Some(entry) = guard.as_ref() {
                if entry.fetched_at.elapsed() < CACHE_TTL {
                    return Self::build_envelope(
                        &entry.events,
                        entry.dropped_count,
                        Some(entry.cached_at_ms),
                        Some(entry.cached_at_ms),
                        false,
                        None,
                    );
                }
            }
        }

        // Network fetch
        match self
            .client
            .get(CALENDAR_URL)
            .header("Accept", "application/json")
            .send()
            .await
        {
            Ok(resp) if resp.status().is_success() => match resp.json::<Value>().await {
                Ok(data) => match sanitize_raw_events(&data) {
                    Ok((events, dropped_count)) => {
                        let now_ms = now_epoch_ms();
                        let mut guard = self.cache.write().await;
                        *guard = Some(CachedCalendar {
                            events: events.clone(),
                            dropped_count,
                            fetched_at: Instant::now(),
                            cached_at_ms: now_ms,
                        });
                        Self::build_envelope(
                            &events,
                            dropped_count,
                            Some(now_ms),
                            Some(now_ms),
                            false,
                            None,
                        )
                    }
                    Err(e) => self.fallback_or_error(&e).await,
                },
                Err(e) => self.fallback_or_error(&format!("JSON parse error: {e}")).await,
            },
            Ok(resp) => {
                self.fallback_or_error(&format!("HTTP {}", resp.status()))
                    .await
            }
            Err(e) => {
                self.fallback_or_error(&format!("Network error: {e}"))
                    .await
            }
        }
    }

    async fn fallback_or_error(&self, err_msg: &str) -> Value {
        let guard = self.cache.read().await;
        if let Some(entry) = guard.as_ref() {
            return Self::build_envelope(
                &entry.events,
                entry.dropped_count,
                None,
                Some(entry.cached_at_ms),
                true,
                Some(err_msg),
            );
        }
        Self::build_envelope(&[], 0, None, None, true, Some(err_msg))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_malformed_events_and_keeps_valid_records() {
        let raw = json!([
            {
                "title": "CPI m/m",
                "country": "USD",
                "date": "2026-12-25T13:30:00-05:00",
                "impact": "High",
                "forecast": "0.3%",
                "previous": "0.2%"
            },
            {
                "title": "Missing Impact Event",
                "country": "EUR",
                "date": "2026-12-25T00:00:00Z",
                "impact": null
            },
            { "title": null, "country": "USD", "date": "2026-12-25T08:00:00Z" },
            { "title": "No Date", "country": "GBP" },
            "not-an-object"
        ]);

        let (events, dropped) = sanitize_raw_events(&raw).expect("array accepted");
        assert_eq!(events.len(), 2);
        assert_eq!(dropped, 3);
        assert_eq!(events[0]["title"], "CPI m/m");
        assert_eq!(events[1]["impact"], "Non-Economic");
        assert_eq!(events[1]["allDay"], false);
    }

    #[test]
    fn rejects_non_array_payload_gracefully() {
        let raw = json!({ "error": "rate limited" });
        assert!(sanitize_raw_events(&raw).is_err());
    }

    #[test]
    fn stale_fallback_marks_stale_true_and_preserves_cached_at_and_error() {
        let rt = tokio::runtime::Runtime::new().expect("tokio runtime");
        rt.block_on(async {
            let state = ForexCacheState::new();
            {
                let mut guard = state.cache.write().await;
                *guard = Some(CachedCalendar {
                    events: vec![json!({
                        "title": "NFP",
                        "country": "USD",
                        "date": "2026-12-25T13:30:00Z",
                        "impact": "High",
                        "forecast": "180K",
                        "previous": "170K",
                        "allDay": false
                    })],
                    dropped_count: 1,
                    fetched_at: Instant::now() - Duration::from_secs(3600),
                    cached_at_ms: 1700000000000,
                });
            }

            let fallback = state.fallback_or_error("Network error: offline").await;
            assert_eq!(fallback["stale"], true);
            assert_eq!(fallback["cachedAt"], 1700000000000u64);
            assert_eq!(fallback["source"], "ForexFactory.com");
            assert_eq!(fallback["error"], "Network error: offline");
            assert_eq!(fallback["events"].as_array().unwrap().len(), 1);
        });
    }
}
