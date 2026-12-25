import { useState, useEffect, useMemo, useCallback, Fragment } from "react";
import "./ForexCalendar.css";
import { fetchForexCalendar, type CalendarEvent } from "./core/bridge/tauriBridge";

interface GroupedDay {
  dateLabel: string;
  events: CalendarEvent[];
}

const WEEKDAY_VI: Record<number, string> = {
  0: "Chủ Nhật",
  1: "Thứ Hai",
  2: "Thứ Ba",
  3: "Thứ Tư",
  4: "Thứ Năm",
  5: "Thứ Sáu",
  6: "Thứ Bảy",
};

function formatDayLabel(dateStr: string): string {
  const d = new Date(dateStr);
  const wd = WEEKDAY_VI[d.getDay()] || "";
  const day = d.getDate().toString().padStart(2, "0");
  const month = (d.getMonth() + 1).toString().padStart(2, "0");
  const year = d.getFullYear();
  return `${wd} – Ngày ${day}/${month}/${year}`;
}

function formatTimeVi(dateStr: string): string {
  const d = new Date(dateStr);
  const h = d.getHours();
  const m = d.getMinutes();
  const mm = m.toString().padStart(2, "0");
  if (h === 0 && m === 0) return "Cả ngày";
  let period = "sáng";
  if (h >= 12 && h < 18) period = "chiều";
  else if (h >= 18) period = "tối";
  const h12 = h > 12 ? h - 12 : h === 0 ? 12 : h;
  return `${h12}:${mm} ${period}`;
}

function dateKey(dateStr: string): string {
  const d = new Date(dateStr);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function groupByDay(events: CalendarEvent[]): GroupedDay[] {
  const map = new Map<string, GroupedDay>();
  for (const ev of events) {
    const key = dateKey(ev.date);
    if (!map.has(key)) {
      map.set(key, { dateLabel: formatDayLabel(ev.date), events: [] });
    }
    map.get(key)!.events.push(ev);
  }
  return Array.from(map.values());
}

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

export interface ForexCalendarProps {
  onResetWindowSize?: () => void;
}

export const ForexCalendar = ({ onResetWindowSize }: ForexCalendarProps) => {
  const [data, setData] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("all"); // all | high | medium | low
  const [searchQuery, setSearchQuery] = useState<string>("");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchForexCalendar();

      if (result && !Array.isArray(result) && 'error' in result) {
        throw new Error(result.error);
      }
      const filtered = Array.isArray(result) ? result : [];
      setData(filtered);
      setError(null);
    } catch (err: any) {
      setError(err?.message || "Không thể tải dữ liệu lịch kinh tế");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let ignore = false;
    const initialFetch = async () => {
      try {
        const result = await fetchForexCalendar();

        if (ignore) return;
        if (result && !Array.isArray(result) && 'error' in result) {
          throw new Error(result.error);
        }
        const filtered = Array.isArray(result) ? result : [];
        setData(filtered);
        setError(null);
      } catch (err: any) {
        if (!ignore) setError(err?.message || "Không thể tải dữ liệu lịch kinh tế");
      } finally {
        if (!ignore) setLoading(false);
      }
    };

    initialFetch();
    return () => {
      ignore = true;
    };
  }, []);

  // Tính số lượng sự kiện theo mức tác động
  const counts = useMemo(() => {
    let high = 0;
    let medium = 0;
    let low = 0;
    for (const item of data) {
      const imp = item.impact.toLowerCase();
      if (imp === "high") high++;
      else if (imp === "medium") medium++;
      else if (imp === "low") low++;
    }
    return { all: data.length, high, medium, low };
  }, [data]);

  // Bộ lọc dữ liệu kết hợp từ khóa tìm kiếm
  const filteredData = useMemo(() => {
    return data.filter((e) => {
      const matchImpact = filter === "all" || e.impact.toLowerCase() === filter;
      const q = searchQuery.trim().toLowerCase();
      const matchSearch =
        q === "" ||
        e.title.toLowerCase().includes(q) ||
        e.country.toLowerCase().includes(q);
      return matchImpact && matchSearch;
    });
  }, [data, filter, searchQuery]);

  const grouped = useMemo(() => groupByDay(filteredData), [filteredData]);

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
                className="ff-search-clear"
                onClick={() => setSearchQuery("")}
                title="Xóa tìm kiếm"
              >
                ✕
              </button>
            )}
          </div>

          {/* Cụm bộ lọc tác động */}
          <div className="ff-filter-group">
            <button
              className={`ff-filter-btn ${filter === "all" ? "active" : ""}`}
              onClick={() => setFilter("all")}
            >
              Tất cả <span className="ff-badge-count">{counts.all}</span>
            </button>
            <button
              className={`ff-filter-btn ff-f-high ${filter === "high" ? "active" : ""}`}
              onClick={() => setFilter("high")}
            >
              <span className="ff-dot-high"></span> Cao{" "}
              <span className="ff-badge-count">{counts.high}</span>
            </button>
            <button
              className={`ff-filter-btn ff-f-med ${filter === "medium" ? "active" : ""}`}
              onClick={() => setFilter("medium")}
            >
              <span className="ff-dot-med"></span> TB{" "}
              <span className="ff-badge-count">{counts.medium}</span>
            </button>
            <button
              className={`ff-filter-btn ff-f-low ${filter === "low" ? "active" : ""}`}
              onClick={() => setFilter("low")}
            >
              <span className="ff-dot-low"></span> Thấp{" "}
              <span className="ff-badge-count">{counts.low}</span>
            </button>
          </div>

          {/* Nút căn chỉnh kích thước chuẩn nếu cửa sổ bị thu quá nhỏ */}
          {onResetWindowSize && (
            <button
              className="ff-action-btn"
              onClick={onResetWindowSize}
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

          {/* Nút làm mới dữ liệu */}
          <button
            className={`ff-action-btn ${loading ? "spinning" : ""}`}
            onClick={loadData}
            title="Làm mới dữ liệu từ Forex Factory"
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

      {/* THÂN BẢNG DỮ LIỆU */}
      <div className="ff-body" onWheel={(e) => e.stopPropagation()}>
        {loading && (
          <div className="ff-status-box">
            <div className="ff-spinner"></div>
            <span>Đang đồng bộ dữ liệu sự kiện kinh tế mới nhất...</span>
          </div>
        )}

        {error && (
          <div className="ff-status-box ff-error-box">
            <span className="ff-error-icon">⚠️</span>
            <span>{error}</span>
            <button className="ff-retry-btn" onClick={loadData}>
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

        {!loading && !error && grouped.length > 0 && (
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
                <Fragment key={`group-${gi}`}>
                  {/* Dải phân cách ngày (Day Ribbon Header) */}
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

                  {/* Danh sách các sự kiện trong ngày */}
                  {group.events.map((ev, ei) => {
                    const timeStr = formatTimeVi(ev.date);
                    const isHigh = ev.impact.toLowerCase() === "high";
                    const isMed = ev.impact.toLowerCase() === "medium";
                    const isLow = ev.impact.toLowerCase() === "low";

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
                      : "NGHỈ LỄ";

                    return (
                      <tr
                        key={`${gi}-${ei}`}
                        className={`ff-row ${
                          gi % 2 === 0 ? "ff-row-even" : "ff-row-odd"
                        } ${isHigh ? "ff-row-high-impact" : ""}`}
                      >
                        <td className="ff-td-time">
                          <span className="ff-time-text">
                            {timeStr || "Cả ngày"}
                          </span>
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

      {/* THANH TRẠNG THÁI CUỐI BẢNG */}
      <div className="ff-footer">
        <div className="ff-footer-left">
          <span className="ff-live-indicator">
            <span className="ff-live-dot"></span> TRỰC TUYẾN
          </span>
          <span className="ff-footer-divider">•</span>
          <span>Hiển thị {filteredData.length} sự kiện</span>
        </div>
        <div className="ff-footer-right">
          <span>
            Múi giờ: <strong>GMT+7</strong>
          </span>
          <span className="ff-footer-divider">•</span>
          <span>
            Nguồn: <strong>ForexFactory.com</strong>
          </span>
        </div>
      </div>
    </div>
  );
};
