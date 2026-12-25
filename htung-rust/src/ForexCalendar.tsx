import { useState, useEffect, useMemo, useCallback, useRef, Fragment } from "react";
import "./ForexCalendar.css";
import { fetchForexCalendar } from "./core/bridge/tauriBridge";
import {
  formatEventTime,
  getLocalTimezoneLabel,
  groupEventsByDay,
  normalizeForexResponse,
  type CalendarEvent,
  type ForexCalendarPayload,
} from "./core/forex/forexValidation";

function getCurrencyFlag(country: string): string {
  const flags: Record<string, string> = {
    USD: "🇺🇸",
    EUR: "🇪🇺",
    GBP: "🇬🇧",
    JPY: "🇯🇵",
    AUD: "🇦🇺",
    CAD: "🇨🇦",
    CHF: "🇨🇭",
    NZD: "🇳🇿",
    CNY: "🇨🇳",
    All: "🌐",
  };
  return flags[country] || "🏳️";
}

function formatUpdatedClock(epochMs: number | null): string {
  if (!epochMs || !Number.isFinite(epochMs)) return "Chưa rõ";
  try {
    const d = new Date(epochMs);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const ss = String(d.getSeconds()).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    const mon = String(d.getMonth() + 1).padStart(2, "0");
    return `${hh}:${mm}:${ss} (${day}/${mon})`;
  } catch {
    return "Chưa rõ";
  }
}

export interface ForexCalendarProps {
  onResetWindowSize?: () => void;
}

export const ForexCalendar = ({ onResetWindowSize }: ForexCalendarProps) => {
  const [payload, setPayload] = useState<ForexCalendarPayload>({
    events: [],
    fetchedAt: null,
    cachedAt: null,
    stale: false,
    source: "ForexFactory.com",
    droppedCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("all"); // all | high | medium | low
  const [searchQuery, setSearchQuery] = useState<string>("");
  const reqSeqRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const tzLabel = useMemo(() => getLocalTimezoneLabel(), []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadData = useCallback(async (forceRefresh = false) => {
    const reqId = ++reqSeqRef.current;
    setLoading(true);
    try {
      const raw = await fetchForexCalendar(forceRefresh);
      // Out-of-order response guard (P2-13): ignore stale responses from older requests
      if (!mountedRef.current || reqSeqRef.current !== reqId) return;

      const normalized = normalizeForexResponse(raw);
      if (normalized.error && normalized.events.length === 0) {
        setPayload(normalized);
        setError(normalized.error);
      } else {
        setPayload(normalized);
        setError(null);
      }
    } catch (err: unknown) {
      if (!mountedRef.current || reqSeqRef.current !== reqId) return;
      const msg = err instanceof Error ? err.message : "Không thể tải dữ liệu lịch kinh tế";
      setError(msg);
      setPayload((prev) =>
        prev.events.length > 0 ? { ...prev, stale: true, error: msg } : prev
      );
    } finally {
      if (mountedRef.current && reqSeqRef.current === reqId) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  const data: CalendarEvent[] = payload.events;

  const counts = useMemo(() => {
    let high = 0;
    let medium = 0;
    let low = 0;
    for (const item of data) {
      const imp = (item.impact || "").toLowerCase();
      if (imp === "high") high++;
      else if (imp === "medium") medium++;
      else if (imp === "low") low++;
    }
    return { all: data.length, high, medium, low };
  }, [data]);

  const filteredData = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.filter((e) => {
      const imp = (e.impact || "").toLowerCase();
      const matchImpact = filter === "all" || imp === filter;
      const matchSearch =
        q === "" ||
        e.title.toLowerCase().includes(q) ||
        e.country.toLowerCase().includes(q);
      return matchImpact && matchSearch;
    });
  }, [data, filter, searchQuery]);

  const grouped = useMemo(() => groupEventsByDay(filteredData), [filteredData]);
  const updatedMs = payload.fetchedAt ?? payload.cachedAt;
  const isStale = payload.stale || Boolean(payload.error);

  return (
    <div className="ff-app" onWheel={(e) => e.stopPropagation()}>
      {/* THANH ĐIỀU HƯỚNG TỐI GIẢN TRẮNG ĐEN (MONOCHROME TOPBAR) */}
      <div className="ff-topbar">
        <div className="ff-topbar-left">
          <div className="ff-branding">
            <span className="ff-logo-icon">📅</span>
            <div className="ff-titles">
              <span className="ff-title">LỊCH KINH TẾ</span>
              <span className="ff-subtitle">FOREX FACTORY</span>
            </div>
          </div>
        </div>

        <div className="ff-topbar-right">
          {/* Ô tìm kiếm nhanh */}
          <div className="ff-search-wrapper">
            <svg
              className="ff-search-icon"
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="11" cy="11" r="8"></circle>
              <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            </svg>
            <input
              type="text"
              className="ff-search-input"
              placeholder="Tìm sự kiện, tiền tệ..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="ff-search-clear"
                onClick={() => setSearchQuery("")}
                aria-label="Xóa tìm kiếm"
                title="Xóa tìm kiếm"
              >
                ✕
              </button>
            )}
          </div>

          {/* Cụm bộ lọc tác động */}
          <div className="ff-filter-group">
            <button
              type="button"
              className={`ff-filter-btn ${filter === "all" ? "active" : ""}`}
              onClick={() => setFilter("all")}
            >
              Tất cả <span className="ff-badge-count">{counts.all}</span>
            </button>
            <button
              type="button"
              className={`ff-filter-btn ff-f-high ${filter === "high" ? "active" : ""}`}
              onClick={() => setFilter("high")}
            >
              <span className="ff-dot-high"></span> Cao{" "}
              <span className="ff-badge-count">{counts.high}</span>
            </button>
            <button
              type="button"
              className={`ff-filter-btn ff-f-med ${filter === "medium" ? "active" : ""}`}
              onClick={() => setFilter("medium")}
            >
              <span className="ff-dot-med"></span> TB{" "}
              <span className="ff-badge-count">{counts.medium}</span>
            </button>
            <button
              type="button"
              className={`ff-filter-btn ff-f-low ${filter === "low" ? "active" : ""}`}
              onClick={() => setFilter("low")}
            >
              <span className="ff-dot-low"></span> Thấp{" "}
              <span className="ff-badge-count">{counts.low}</span>
            </button>
          </div>

          {onResetWindowSize && (
            <button
              type="button"
              className="ff-action-btn"
              onClick={onResetWindowSize}
              aria-label="Khôi phục kích thước chuẩn lịch kinh tế"
              title="Khôi phục kích thước chuẩn hiển thị đầy đủ (880x620)"
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M15 3h6v6"></path>
                <path d="M9 21H3v-6"></path>
                <path d="M21 3l-7 7"></path>
                <path d="M3 21l7-7"></path>
              </svg>
            </button>
          )}

          {/* Nút làm mới dữ liệu (forceRefresh = true) */}
          <button
            type="button"
            className={`ff-action-btn ${loading ? "spinning" : ""}`}
            onClick={() => loadData(true)}
            aria-label="Làm mới dữ liệu từ Forex Factory"
            title="Làm mới dữ liệu từ Forex Factory (bỏ qua cache)"
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="23 4 23 10 17 10"></polyline>
              <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
            </svg>
          </button>
        </div>
      </div>

      {/* CẢNH BÁO DỮ LIỆU CACHE CŨ KHI MẤT KẾT NỐI (P2-13) */}
      {isStale && data.length > 0 && (
        <div className="ff-stale-banner" role="status">
          <span>
            ⚠️ Đang hiển thị dữ liệu cache cũ lúc {formatUpdatedClock(payload.cachedAt)}
            {payload.error ? ` (${payload.error})` : ""}
          </span>
          <button type="button" className="ff-retry-btn" onClick={() => loadData(true)}>
            Tải lại
          </button>
        </div>
      )}

      {/* THÂN BẢNG DỮ LIỆU */}
      <div className="ff-body" onWheel={(e) => e.stopPropagation()}>
        {loading && data.length === 0 && (
          <div className="ff-status-box">
            <div className="ff-spinner"></div>
            <span>Đang đồng bộ dữ liệu sự kiện kinh tế mới nhất...</span>
          </div>
        )}

        {error && data.length === 0 && (
          <div className="ff-status-box ff-error-box">
            <span className="ff-error-icon">⚠️</span>
            <span>{error}</span>
            <button type="button" className="ff-retry-btn" onClick={() => loadData(true)}>
              Thử lại
            </button>
          </div>
        )}

        {!loading && !error && filteredData.length === 0 && (
          <div className="ff-status-box">
            <span style={{ fontSize: 26, marginBottom: 6 }}>🔍</span>
            <span>Không tìm thấy sự kiện kinh tế nào phù hợp với bộ lọc hiện tại.</span>
          </div>
        )}

        {grouped.length > 0 && (
          <table className="ff-table">
            <thead>
              <tr>
                <th className="ff-th-time">GIỜ</th>
                <th className="ff-th-ccy">TIỀN TỆ</th>
                <th className="ff-th-impact">TÁC ĐỘNG</th>
                <th className="ff-th-event">SỰ KIỆN KINH TẾ</th>
                <th className="ff-th-val">DỰ BÁO</th>
                <th className="ff-th-val">TRƯỚC ĐÓ</th>
              </tr>
            </thead>
            <tbody>
              {grouped.map((group, gi) => (
                <Fragment key={group.dateKey}>
                  <tr className="ff-day-header-row">
                    <td colSpan={6}>
                      <div className="ff-day-header-content">
                        <div className="ff-day-header-title">
                          <span className="ff-day-icon">📅</span>
                          <span>{group.dateLabel}</span>
                        </div>
                        <span className="ff-day-header-count">
                          {group.events.length} sự kiện
                        </span>
                      </div>
                    </td>
                  </tr>

                  {group.events.map((ev, ei) => {
                    const timeStr = formatEventTime(ev);
                    const imp = (ev.impact || "").toLowerCase();
                    const isHigh = imp === "high";
                    const isMed = imp === "medium";
                    const isLow = imp === "low";

                    const impactClass = isHigh
                      ? "ff-impact-high"
                      : isMed
                      ? "ff-impact-medium"
                      : isLow
                      ? "ff-impact-low"
                      : "ff-impact-holiday";

                    const impactText = isHigh
                      ? "CAO"
                      : isMed
                      ? "TRUNG BÌNH"
                      : isLow
                      ? "THẤP"
                      : "KHÁC";

                    return (
                      <tr
                        key={`${group.dateKey}-${ei}-${ev.country}-${ev.title}`}
                        className={`ff-row ${
                          gi % 2 === 0 ? "ff-row-even" : "ff-row-odd"
                        } ${isHigh ? "ff-row-high-impact" : ""}`}
                      >
                        <td className="ff-td-time">
                          <span className="ff-time-text">{timeStr}</span>
                        </td>
                        <td className="ff-td-ccy">
                          <span className={`ff-ccy-badge ff-ccy-${ev.country}`}>
                            <span className="ff-ccy-flag">
                              {getCurrencyFlag(ev.country)}
                            </span>
                            <span className="ff-ccy-code">{ev.country}</span>
                          </span>
                        </td>
                        <td className="ff-td-impact">
                          <span className={`ff-impact-badge ${impactClass}`}>
                            <span className="ff-impact-dot"></span>
                            <span className="ff-impact-label">{impactText}</span>
                          </span>
                        </td>
                        <td className="ff-td-event" title={ev.title}>
                          <span className="ff-event-title">{ev.title}</span>
                        </td>
                        <td className="ff-td-val">
                          {ev.forecast ? (
                            <span className="ff-val-text">{ev.forecast}</span>
                          ) : (
                            <span className="ff-val-empty">—</span>
                          )}
                        </td>
                        <td className="ff-td-val">
                          {ev.previous ? (
                            <span className="ff-val-prev-text">
                              {ev.previous}
                            </span>
                          ) : (
                            <span className="ff-val-empty">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* THANH TRẠNG THÁI CUỐI BẢNG — MINH BẠCH NGUỒN, THỜI ĐIỂM, MÚI GIỜ & STALE */}
      <div className="ff-footer">
        <div className="ff-footer-left">
          <span className={`ff-live-indicator ${isStale ? "stale" : ""}`}>
            <span className="ff-live-dot"></span>{" "}
            {isStale ? "DỮ LIỆU CŨ (CACHE)" : "ĐÃ ĐỒNG BỘ"}
          </span>
          <span className="ff-footer-divider">•</span>
          <span>
            {filteredData.length} sự kiện
            {payload.droppedCount > 0 ? ` (bỏ qua ${payload.droppedCount} bản ghi lỗi)` : ""}
          </span>
          <span className="ff-footer-divider">•</span>
          <span>Cập nhật: {formatUpdatedClock(updatedMs)}</span>
        </div>
        <div className="ff-footer-right">
          <span>
            Múi giờ: <strong>{tzLabel}</strong>
          </span>
          <span className="ff-footer-divider">•</span>
          <span>
            Nguồn: <strong>{payload.source}</strong>
          </span>
        </div>
      </div>
    </div>
  );
};
