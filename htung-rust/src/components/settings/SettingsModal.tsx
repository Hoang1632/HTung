import React, { memo, useState } from 'react';
import bgAnimeMeadowImg from '../../assets/bg-anime-meadow.jpg';
import bgBlackholeImg from '../../assets/bg-blackhole.jpg';
import shinChanImg from '../../assets/shin-chan.jpg';
import bgStarrySkyImg from '../../assets/bg-starry-sky.jpg';
import { isTauriRuntime } from '../../core/bridge/tauriBridge';

// ============================================================================
// HOISTED STATIC ASSETS & ICONS (vercel-react-best-practices: rendering-hoist-jsx)
// MONOCHROMATIC BLACK & WHITE EDITION (appllama-app-design-skill)
// ============================================================================

const APPEARANCE_ICON = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2" y="3" width="20" height="14" rx="1" />
    <line x1="8" y1="21" x2="16" y2="21" />
    <line x1="12" y1="17" x2="12" y2="21" />
  </svg>
);

const GENERAL_ICON = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="4" y="4" width="16" height="16" rx="1" />
    <rect x="9" y="9" width="6" height="6" />
    <line x1="9" y1="1" x2="9" y2="4" />
    <line x1="15" y1="1" x2="15" y2="4" />
    <line x1="9" y1="20" x2="9" y2="23" />
    <line x1="15" y1="20" x2="15" y2="23" />
    <line x1="20" y1="9" x2="23" y2="9" />
    <line x1="20" y1="14" x2="23" y2="14" />
    <line x1="1" y1="9" x2="4" y2="9" />
    <line x1="1" y1="14" x2="4" y2="14" />
  </svg>
);

const SHORTCUTS_ICON = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2" y="4" width="20" height="16" rx="1" />
    <path d="M6 8h.001M10 8h.001M14 8h.001M18 8h.001M6 12h.001M10 12h.001M14 12h.001M18 12h.001M8 16h8" />
  </svg>
);

const MUSIC_ICON = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 18V5l12-2v13" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="18" cy="16" r="3" />
  </svg>
);

const ACCOUNT_ICON = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </svg>
);

const GOOGLE_ICON = (
  <svg width={18} height={18} viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="currentColor"
      d="M12 10.2v3.9h5.5c-.24 1.26-.96 2.33-2.04 3.04l3.3 2.56c1.92-1.77 3.03-4.38 3.03-7.47 0-.72-.06-1.42-.19-2.03H12z"
      opacity="0.9"
    />
    <path
      fill="currentColor"
      d="M6.53 14.32l-.74.57-2.63 2.05C4.8 20.19 8.14 22.4 12 22.4c2.97 0 5.46-.98 7.28-2.66l-3.3-2.56c-.98.66-2.23 1.05-3.98 1.05-3.06 0-5.65-2.07-6.57-4.85z"
      opacity="0.7"
    />
    <path
      fill="currentColor"
      d="M3.16 7.06C2.42 8.53 2 10.21 2 12s.42 3.47 1.16 4.94l3.37-2.62a6.45 6.45 0 0 1 0-4.64L3.16 7.06z"
      opacity="0.5"
    />
    <path
      fill="currentColor"
      d="M12 5.77c1.62 0 3.07.56 4.21 1.65l3.15-3.15C17.45 2.49 14.97 1.6 12 1.6 8.14 1.6 4.8 3.81 3.16 7.06l3.37 2.62C7.45 7.84 9.04 5.77 12 5.77z"
      opacity="0.8"
    />
  </svg>
);

// ============================================================================
// MEMOIZED SUBCOMPONENTS (vercel-react-best-practices: rerender-memo & rerender-no-inline-components)
// ============================================================================

interface SettingsSidebarProps {
  activeTab: string;
  onSelectTab: (tab: string) => void;
  trackCount: number;
  isBackendConnected: boolean;
}

export const SettingsSidebar = memo(function SettingsSidebar({
  activeTab,
  onSelectTab,
  trackCount,
  isBackendConnected,
}: SettingsSidebarProps) {
  return (
    <aside className="settings-sidebar hyper-sidebar hiphop-sidebar">
      <div>
        {/* BRAND LOGO: CHỈ HIỂN THỊ DUY NHẤT CHỮ HTUNG MỎNG & SANG */}
        <div className="sidebar-brand-htung">
          <span className="brand-htung-text">HTUNG</span>
        </div>

        {/* MONOCHROMATIC NAVIGATION TABS */}
        <nav className="settings-tabs-list">
          <button
            type="button"
            className={`tab-item hiphop-tab ${activeTab === 'appearance' ? 'active' : ''}`}
            onClick={() => onSelectTab('appearance')}
          >
            <span className="tab-icon appearance-icon">{APPEARANCE_ICON}</span>
            <div className="tab-label-group">
              <span className="tab-label">Tuỳ chỉnh màn hình</span>
              <span className={`hiphop-pill font-mono ${activeTab === 'appearance' ? 'gold' : ''}`}>UI</span>
            </div>
          </button>

          <button
            type="button"
            className={`tab-item hiphop-tab ${activeTab === 'general' ? 'active' : ''}`}
            onClick={() => onSelectTab('general')}
          >
            <span className="tab-icon general-icon">{GENERAL_ICON}</span>
            <div className="tab-label-group">
              <span className="tab-label">Phần cứng</span>
              <span className={`hiphop-pill font-mono ${activeTab === 'general' ? 'gold' : ''}`}>GPU</span>
            </div>
          </button>

          <button
            type="button"
            className={`tab-item hiphop-tab ${activeTab === 'shortcuts' ? 'active' : ''}`}
            onClick={() => onSelectTab('shortcuts')}
          >
            <span className="tab-icon shortcuts-icon">{SHORTCUTS_ICON}</span>
            <div className="tab-label-group">
              <span className="tab-label">Nút tắt</span>
              <span className={`hiphop-pill font-mono ${activeTab === 'shortcuts' ? 'gold' : ''}`}>KEYS</span>
            </div>
          </button>

          <button
            type="button"
            className={`tab-item hiphop-tab ${activeTab === 'music' ? 'active' : ''}`}
            onClick={() => onSelectTab('music')}
          >
            <span className="tab-icon music-icon">{MUSIC_ICON}</span>
            <div className="tab-label-group">
              <span className="tab-label">Lưu trữ nhạc</span>
              <span className={`hiphop-pill font-mono ${activeTab === 'music' ? 'gold' : ''}`}>{trackCount} TRK</span>
            </div>
          </button>

          <button
            type="button"
            className={`tab-item hiphop-tab ${activeTab === 'account' ? 'active' : ''}`}
            onClick={() => onSelectTab('account')}
          >
            <span className="tab-icon account-icon">{ACCOUNT_ICON}</span>
            <div className="tab-label-group">
              <span className="tab-label">Account</span>
              <span className={`hiphop-pill font-mono ${activeTab === 'account' ? 'gold' : ''}`}>USER</span>
            </div>
          </button>
        </nav>
      </div>

      {/* FOOTER EQUALIZER / STATUS */}
      <div className="sidebar-footer-card hyper-card hiphop-footer">
        <div className="vu-meter-mini">
          <span className="vu-bar b1" />
          <span className="vu-bar b2" />
          <span className="vu-bar b3" />
          <span className="vu-bar b4" />
        </div>
        <div className="footer-status-text">
          <span className="status-title font-mono">24-BIT / 96KHZ SQLITE</span>
          <span className="status-desc font-mono">
            {isBackendConnected ? 'MASTERED & SYNCED' : 'OFFLINE RIG'}
          </span>
        </div>
      </div>
    </aside>
  );
});

// ----------------------------------------------------------------------------
// TAB 1: APPEARANCE TAB CONTENT (MEMOIZED)
// ----------------------------------------------------------------------------
interface AppearanceTabContentProps {
  bgUrl: string;
  setBgUrl: (url: string) => void;
  bgDim: number;
  setBgDim: (dim: number) => void;
  bgSize: string;
  setBgSize: (size: string) => void;
}

export const AppearanceTabContent = memo(function AppearanceTabContent({
  bgUrl,
  setBgUrl,
  bgDim,
  setBgDim,
  bgSize,
  setBgSize,
}: AppearanceTabContentProps) {
  const isPreset =
    bgUrl === bgAnimeMeadowImg ||
    bgUrl === bgBlackholeImg ||
    bgUrl === shinChanImg ||
    bgUrl === bgStarrySkyImg;
  const displayCustomUrl = isPreset ? '' : bgUrl;

  return (
    <div className="tab-pane-container">
      {/* VINYL / MIXTAPE PRESET ARTWORK */}
      <div className="setting-section hiphop-box">
        <div className="section-header-row mb-2">
          <label className="section-label">MIXTAPE COVERS & ARTWORK (FULL HD MASTER)</label>
          <span className="hiphop-tag gold font-mono">STUDIO GRADE</span>
        </div>
        <div className="preset-grid hiphop-grid">
          {/* CARD 1 */}
          <div
            className={`preset-card-album ${bgUrl === bgAnimeMeadowImg ? 'active' : ''}`}
            onClick={() => {
              setBgUrl(bgAnimeMeadowImg);
              setBgDim(0.0);
              setBgSize('cover');
            }}
          >
            <div
              className="album-art-top"
              style={{ backgroundImage: `url('${bgAnimeMeadowImg}')` }}
            >
              <span className="vinyl-badge chillhop font-mono">💽 CHILLHOP</span>
              {bgUrl === bgAnimeMeadowImg && <span className="gold-check-icon">★</span>}
            </div>
            <div className="album-art-bottom">
              <span className="album-title font-mono">Ghibli Lo-Fi Meadow</span>
              <span className="album-subtitle font-mono">BPM 85 · VIBE CODING</span>
            </div>
          </div>

          {/* CARD 2 */}
          <div
            className={`preset-card-album ${bgUrl === bgBlackholeImg ? 'active' : ''}`}
            onClick={() => {
              setBgUrl(bgBlackholeImg);
              setBgDim(0.4);
              setBgSize('cover');
            }}
          >
            <div
              className="album-art-top"
              style={{ backgroundImage: `url('${bgBlackholeImg}')` }}
            >
              <span className="vinyl-badge trap font-mono">🪐 DARK TRAP</span>
              {bgUrl === bgBlackholeImg && <span className="gold-check-icon">★</span>}
            </div>
            <div className="album-art-bottom">
              <span className="album-title font-mono">808 Cosmic Void</span>
              <span className="album-subtitle font-mono">BPM 140 · DEEP DRILL</span>
            </div>
          </div>

          {/* CARD 3 */}
          <div
            className={`preset-card-album ${bgUrl === shinChanImg ? 'active' : ''}`}
            onClick={() => {
              setBgUrl(shinChanImg);
              setBgDim(0.0);
              setBgSize('cover');
            }}
          >
            <div
              className="album-art-top"
              style={{ backgroundImage: `url('${shinChanImg}')` }}
            >
              <span className="vinyl-badge boombox font-mono">🛹 BOOMBOX</span>
              {bgUrl === shinChanImg && <span className="gold-check-icon">★</span>}
            </div>
            <div className="album-art-bottom">
              <span className="album-title font-mono">Shin-Chan Streetwear</span>
              <span className="album-subtitle font-mono">BPM 95 · OLD SCHOOL</span>
            </div>
          </div>

          {/* CARD 4: STARRY METEOR NIGHT */}
          <div
            className={`preset-card-album ${bgUrl === bgStarrySkyImg ? 'active' : ''}`}
            onClick={() => {
              setBgUrl(bgStarrySkyImg);
              setBgDim(0.2);
              setBgSize('cover');
            }}
          >
            <div
              className="album-art-top"
              style={{ backgroundImage: `url('${bgStarrySkyImg}')` }}
            >
              <span className="vinyl-badge meteor font-mono">🌠 METEOR</span>
              {bgUrl === bgStarrySkyImg && <span className="gold-check-icon">★</span>}
            </div>
            <div className="album-art-bottom">
              <span className="album-title font-mono">Starry Meteor Night</span>
              <span className="album-subtitle font-mono">BPM 75 · CHILL MIDNIGHT</span>
            </div>
          </div>
        </div>
      </div>

      {/* CUSTOM URL INPUT */}
      <div className="setting-section hiphop-box">
        <label className="section-label">CUSTOM COVER ART URL (IMGUR, PINTEREST, UNSPLASH)</label>
        <div className="input-group hiphop-input-group">
          <span className="input-prefix gold-prefix">🎙️</span>
          <input
            type="text"
            className="setting-input-clean font-mono"
            value={displayCustomUrl}
            onChange={(e) => setBgUrl(e.target.value)}
            placeholder={
              isPreset
                ? 'Đang dùng preset mặc định. Dán link ảnh mới vào đây để đổi...'
                : 'Dán liên kết ảnh từ web...'
            }
          />
          {!isPreset && (
            <button
              type="button"
              className="input-clear-btn font-mono"
              onClick={() => setBgUrl(bgAnimeMeadowImg)}
              title="Đặt lại preset mặc định"
            >
              ĐẶT LẠI
            </button>
          )}
        </div>
      </div>

      {/* CROSSFADER / DIM LEVEL */}
      <div className="setting-section hiphop-box">
        <div className="section-header-row mb-2">
          <div>
            <label className="section-label" style={{ marginBottom: 2 }}>
              LIGHTING & DIM CROSSFADER (ĐỘ TỐI NỀN)
            </label>
            <p className="section-hint">Hạ độ sáng để làm nổi bật biểu đồ Trading và cửa sổ công việc</p>
          </div>
          <span className="dim-level-badge gold-badge font-mono">{Math.round(bgDim * 100)}% DIM</span>
        </div>
        <div className="slider-wrapper">
          <input
            type="range"
            className="hyper-slider dj-crossfader"
            min="0"
            max="0.9"
            step="0.05"
            value={bgDim}
            onChange={(e) => setBgDim(parseFloat(e.target.value))}
          />
        </div>
      </div>

      {/* BG SIZE / ASPECT RATIO */}
      <div className="setting-section hiphop-box section-row">
        <div>
          <label className="section-label" style={{ marginBottom: 2 }}>ASPECT RATIO (TỶ LỆ MÀN HÌNH)</label>
          <p className="section-hint">Căn chỉnh tỷ lệ khung ảnh theo phong cách Full Screen hoặc Raw Analog</p>
        </div>
        <select
          className="setting-select hiphop-select font-mono"
          value={bgSize}
          onChange={(e) => setBgSize(e.target.value)}
        >
          <option value="cover">Lấp đầy (Mastered Cover - Khuyên dùng)</option>
          <option value="contain">Vừa khít khung hình (Original Scale)</option>
          <option value="100% 100%">Kéo giãn toàn bộ (Stretch 100%)</option>
          <option value="auto">Kích thước gốc (Raw Analog)</option>
        </select>
      </div>
    </div>
  );
});

// ----------------------------------------------------------------------------
// TAB 2: GENERAL TAB CONTENT (MEMOIZED)
// ----------------------------------------------------------------------------
interface GeneralTabContentProps {
  ecoMode: boolean;
  setEcoMode: (mode: boolean) => void;
}

export const GeneralTabContent = memo(function GeneralTabContent({
  ecoMode,
  setEcoMode,
}: GeneralTabContentProps) {
  return (
    <div className="tab-pane-container">
      <div className="setting-section hiphop-box section-row">
        <div className="section-text-max">
          <div className="label-with-tag">
            <span className="section-label bold gold-text">⚡ ECO MODE (TẠM NGƯNG WEBVIEW ẨN)</span>
            <span className="hiphop-pill amber font-mono">TIẾT KIỆM TÀI NGUYÊN</span>
          </div>
          <p className="section-hint leading">
            Gọi WebView2 TrySuspend cho các cửa sổ ngoài khung nhìn/bị che và giảm hiệu ứng mờ/bóng GPU trên vỏ ứng dụng. Không tự đóng tab đang mở, không xóa cookie hay đăng xuất phiên làm việc.
          </p>
        </div>

        {/* GOLD ACCENT IOS SWITCH */}
        <div
          role="switch"
          aria-checked={ecoMode}
          tabIndex={0}
          className={`ios-switch hiphop-switch ${ecoMode ? 'on' : ''}`}
          onClick={() => setEcoMode(!ecoMode)}
          onKeyDown={(e) => {
            if (e.key === ' ' || e.key === 'Enter') {
              e.preventDefault();
              setEcoMode(!ecoMode);
            }
          }}
        >
          <div className="ios-switch-thumb" />
        </div>
      </div>

      <div className="setting-section hiphop-box section-row">
        <div className="section-text-max">
          <span className="section-label bold font-mono">GPU HARDWARE ACCELERATION (60 FPS MASTER)</span>
          <p className="section-hint leading">
            Kích hoạt card đồ hoạ rời (NVIDIA / AMD) để cuộn và kéo thả không gian vô cực mượt như lướt fader bàn DJ.
          </p>
        </div>
        <div className="ios-switch hiphop-switch on">
          <div className="ios-switch-thumb" />
        </div>
      </div>
    </div>
  );
});

// ----------------------------------------------------------------------------
// TAB 3: SHORTCUTS TAB CONTENT (MEMOIZED) - MPC DRUM PADS
// ----------------------------------------------------------------------------
interface ShortcutsTabContentProps {
  zoomInKey: string;
  setZoomInKey: (key: string) => void;
  zoomOutKey: string;
  setZoomOutKey: (key: string) => void;
  panUpKey: string;
  setPanUpKey: (key: string) => void;
  panDownKey: string;
  setPanDownKey: (key: string) => void;
  panLeftKey: string;
  setPanLeftKey: (key: string) => void;
  panRightKey: string;
  setPanRightKey: (key: string) => void;
}

export const ShortcutsTabContent = memo(function ShortcutsTabContent({
  zoomInKey,
  setZoomInKey,
  zoomOutKey,
  setZoomOutKey,
  panUpKey,
  setPanUpKey,
  panDownKey,
  setPanDownKey,
  panLeftKey,
  setPanLeftKey,
  panRightKey,
  setPanRightKey,
}: ShortcutsTabContentProps) {
  const [recordingField, setRecordingField] = useState<string | null>(null);

  const shortcutItems = [
    { id: 'zoomIn', label: 'Zoom In (Phóng To)', value: zoomInKey, setter: setZoomInKey, padNum: 'PAD 01' },
    { id: 'zoomOut', label: 'Zoom Out (Thu Nhỏ)', value: zoomOutKey, setter: setZoomOutKey, padNum: 'PAD 02' },
    { id: 'panUp', label: 'Pan Up (Cuộn Lên)', value: panUpKey, setter: setPanUpKey, padNum: 'PAD 03' },
    { id: 'panDown', label: 'Pan Down (Cuộn Xuống)', value: panDownKey, setter: setPanDownKey, padNum: 'PAD 04' },
    { id: 'panLeft', label: 'Pan Left (Sang Trái)', value: panLeftKey, setter: setPanLeftKey, padNum: 'PAD 05' },
    { id: 'panRight', label: 'Pan Right (Sang Phải)', value: panRightKey, setter: setPanRightKey, padNum: 'PAD 06' },
  ];

  return (
    <div className="tab-pane-container">
      <div className="section-header-row mb-1">
        <label className="section-label">AKAI MPC STYLE TRIGGER PADS (BẤM ĐỂ GÁN PHÍM)</label>
        <span className="hiphop-tag cyan font-mono">16-PAD MATRIX</span>
      </div>
      <p className="section-hint mb-3">
        Nhấp chuột vào pad tương ứng rồi ấn phím trên bàn phím của bạn để thiết lập thao tác điều hướng.
      </p>

      <div className="shortcuts-grid mpc-grid">
        {shortcutItems.map((item) => {
          const isRecording = recordingField === item.id;
          const displayKey = item.value === ' ' ? 'Space' : item.value || 'None';

          return (
            <div key={item.id} className="hyper-card mpc-pad-card">
              <div className="mpc-pad-info">
                <span className="mpc-pad-num font-mono">{item.padNum}</span>
                <span className="shortcut-label">{item.label}</span>
              </div>
              <button
                type="button"
                className={`keycap mpc-keycap ${isRecording ? 'recording' : ''}`}
                onClick={() => setRecordingField(item.id)}
                onKeyDown={(e) => {
                  if (isRecording) {
                    e.preventDefault();
                    e.stopPropagation();
                    item.setter(e.key);
                    setRecordingField(null);
                  }
                }}
                onBlur={() => {
                  if (isRecording) setRecordingField(null);
                }}
                title={isRecording ? 'Bấm phím để gán...' : 'Bấm để đổi phím'}
              >
                {isRecording ? 'TRIGGER...' : displayKey}
              </button>
            </div>
          );
        })}

        <div className="hyper-card mpc-pad-card">
          <div className="mpc-pad-info">
            <span className="mpc-pad-num font-mono">PAD 07</span>
            <span className="shortcut-label">Omnibox Finder</span>
          </div>
          <span className="keycap mpc-keycap static">Ctrl + K</span>
        </div>

        <div className="hyper-card mpc-pad-card">
          <div className="mpc-pad-info">
            <span className="mpc-pad-num font-mono">PAD 08</span>
            <span className="shortcut-label">Recenter Canvas</span>
          </div>
          <span className="keycap mpc-keycap static">Home</span>
        </div>
      </div>
    </div>
  );
});

// ----------------------------------------------------------------------------
// TAB 4: MUSIC TAB CONTENT (MEMOIZED) - VINYL & CRATE DIGGING
// ----------------------------------------------------------------------------
interface MusicTabContentProps {
  playlist: File[];
  setPlaylist: React.Dispatch<React.SetStateAction<File[]>>;
  currentTrackIndex: number;
  setCurrentTrackIndex: (idx: number) => void;
  setIsMusicPlaying: (playing: boolean) => void;
}

export const MusicTabContent = memo(function MusicTabContent({
  playlist,
  setPlaylist,
  currentTrackIndex,
  setCurrentTrackIndex,
  setIsMusicPlaying,
}: MusicTabContentProps) {
  return (
    <div className="tab-pane-container">
      {/* CRATE DIGGING UPLOAD BOX */}
      <label className="upload-dropzone hyper-card hiphop-crate">
        <input
          type="file"
          accept="audio/*"
          multiple
          className="hidden-file-input"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              const newFiles = Array.from(e.target.files);
              setPlaylist((prev) => [...prev, ...newFiles]);
              if (currentTrackIndex === -1) {
                setCurrentTrackIndex(0);
              }
            }
          }}
        />
        <div className="dropzone-content">
          <span className="dropzone-title">CRATE DIGGING — THÊM BEAT & TRACKS MỚI</span>
          <span className="dropzone-subtitle font-mono">
            Hỗ trợ MP3, WAV, FLAC, 320 KBPS Studio Masters · Nhấp để duyệt file
          </span>
        </div>
      </label>

      {/* TRACKLIST */}
      <div className="setting-section hiphop-box">
        <div className="section-header-row mb-2">
          <label className="section-label">PLAYLIST CRATE ({playlist.length} TRACKS)</label>
          <span className="hiphop-tag font-mono">LOOP ∞ AUDIO DECK</span>
        </div>

        <div className="tracks-scroll-list hiphop-tracks-list">
          {playlist.length === 0 ? (
            <div className="tracks-empty hyper-card hiphop-empty">
              <span>Crate của bạn đang trống. Hãy kéo thả vài bản beat 808 hoặc lofi để thư giãn!</span>
            </div>
          ) : (
            playlist.map((file, idx) => {
              const isCurrent = idx === currentTrackIndex;
              return (
                <div
                  key={`${file.name}-${idx}`}
                  className={`track-item hyper-card hiphop-track-item ${isCurrent ? 'current-playing' : ''}`}
                  onClick={() => {
                    setCurrentTrackIndex(idx);
                    setIsMusicPlaying(true);
                  }}
                >
                  <div className="track-left">
                    <span className={`track-idx font-mono ${isCurrent ? 'spinning-vinyl' : ''}`}>
                      {isCurrent ? '▶' : (idx + 1 < 10 ? `0${idx + 1}` : idx + 1)}
                    </span>
                    <span className="track-name font-mono" title={file.name}>
                      {file.name.replace(/\.[^/.]+$/, '')}
                    </span>
                  </div>

                  <div className="track-actions">
                    {isCurrent && <span className="playing-badge font-mono">ON AIR</span>}
                    <button
                      type="button"
                      className="track-delete-btn hiphop-del-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPlaylist((prev) => prev.filter((_, i) => i !== idx));
                        if (currentTrackIndex === idx) {
                          setCurrentTrackIndex(idx < playlist.length - 1 ? idx : -1);
                          setIsMusicPlaying(false);
                        } else if (currentTrackIndex > idx) {
                          setCurrentTrackIndex(currentTrackIndex - 1);
                        }
                      }}
                      title="Xoá track này khỏi crate"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
});

// ----------------------------------------------------------------------------
// TAB 5: LOCAL PROFILE & JSON STORAGE STATUS (HONEST OFFLINE WORKSPACE - P1-08)
// ----------------------------------------------------------------------------
interface AccountTabContentProps {
  currentUser: string;
  onLogin: (account: string) => void;
  isBackendConnected: boolean;
  saveStatus?: 'saved' | 'dirty' | 'saving' | 'error' | 'corrupt';
  saveError?: string | null;
}

export const AccountTabContent = memo(function AccountTabContent({
  currentUser,
  onLogin,
  isBackendConnected,
  saveStatus = 'saved',
  saveError = null,
}: AccountTabContentProps) {
  const [profileInput, setProfileInput] = useState('');

  const statusText =
    saveStatus === 'saved'
      ? 'ĐÃ LƯU CỤC BỘ'
      : saveStatus === 'saving'
      ? 'ĐANG LƯU...'
      : saveStatus === 'dirty'
      ? 'CHƯA LƯU (ĐANG CHỜ GHI)'
      : saveStatus === 'corrupt'
      ? 'CẢNH BÁO: TỆP HỒ SƠ HỎNG (TẠM DỪNG GHI ĐÈ)'
      : 'LỖI LƯU TRỮ';

  const handleSwitchCustomProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = profileInput.trim();
    if (!cleaned) return;
    onLogin(cleaned);
    setProfileInput('');
  };

  return (
    <div className="tab-pane-container account-center-pane">
      <div className="account-card hyper-card hiphop-account-card">
        <h4 className="account-title font-mono">HỒ SƠ CỤC BỘ & LƯU TRỮ JSON</h4>
        <p className="account-desc">
          Mỗi hồ sơ lưu riêng layout cửa sổ, Bong bóng, hình nền và phím tắt bằng tệp JSON cục bộ trên máy. Phiên đăng nhập trong các trang web bên ngoài được quản lý riêng bởi trình duyệt WebView2.
        </p>

        <div className="user-profile-box hiphop-profile">
          <h5 className="user-name font-mono">Hồ sơ hiện tại: {currentUser}</h5>
          <p className="user-status-text font-mono">
            {isBackendConnected ? 'LƯU TRỮ JSON CỤC BỘ (RUST ATOMIC)' : 'CHẾ ĐỘ TRÌNH DUYỆT (LOCALSTORAGE)'} · {statusText}
          </p>
          {saveError && (
            <p className="login-note font-mono" style={{ color: '#fca5a5' }}>
              {saveError}
            </p>
          )}

          <form
            onSubmit={handleSwitchCustomProfile}
            style={{ display: 'flex', gap: 8, width: '100%', maxWidth: 340, marginTop: 10 }}
          >
            <input
              type="text"
              className="dock-input"
              style={{
                border: '1px solid rgba(255,255,255,0.2)',
                borderRadius: 6,
                height: 32,
                padding: '0 10px',
              }}
              value={profileInput}
              onChange={(e) => setProfileInput(e.target.value)}
              placeholder="Tên hồ sơ mới (VD: trader_btc)..."
              aria-label="Tên hồ sơ cục bộ"
            />
            <button type="submit" className="window-inline-btn primary">
              Chuyển hồ sơ
            </button>
          </form>

          {currentUser !== 'default' && (
            <button
              type="button"
              className="btn-danger hiphop-logout-btn font-mono"
              style={{ marginTop: 10 }}
              onClick={() => onLogin('default')}
            >
              QUAY VỀ HỒ SƠ MẶC ĐỊNH (DEFAULT)
            </button>
          )}
        </div>

        <div className="user-login-box" style={{ marginTop: 14, opacity: 0.65 }}>
          <button
            type="button"
            className="google-login-btn hiphop-login-btn"
            disabled
            title="Đăng nhập Google & đồng bộ đám mây chưa được triển khai trong phiên bản offline này"
            style={{ cursor: 'not-allowed', opacity: 0.55 }}
          >
            {GOOGLE_ICON}
            <span className="font-mono font-bold">GOOGLE CLOUD SYNC (SẮP RA MẮT)</span>
          </button>

          <p className="login-note font-mono">
            Phiên bản hiện tại hoạt động hoàn toàn ngoại tuyến (JSON cục bộ), không gửi dữ liệu lên máy chủ ngoài.
          </p>

          <div className="backend-status-badge hiphop-status-pill">
            <span className={`status-dot small ${isBackendConnected ? 'online' : 'offline'}`} />
            <span className="status-label font-mono">
              STORAGE: {isBackendConnected ? 'LOCAL JSON ATOMIC READY' : 'BROWSER LOCALSTORAGE'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
});

// ============================================================================
// MAIN SETTINGS MODAL CONTAINER
// ============================================================================

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  currentUser: string;
  onLogin: (account: string) => void;
  saveStatus?: 'saved' | 'dirty' | 'saving' | 'error' | 'corrupt';
  saveError?: string | null;
  bgUrl: string;
  setBgUrl: (url: string) => void;
  bgDim: number;
  setBgDim: (dim: number) => void;
  bgSize: string;
  setBgSize: (size: string) => void;
  toolbarColor: string;
  setToolbarColor: (color: string) => void;
  ecoMode: boolean;
  setEcoMode: (mode: boolean) => void;
  zoomInKey: string;
  setZoomInKey: (key: string) => void;
  zoomOutKey: string;
  setZoomOutKey: (key: string) => void;
  panUpKey: string;
  setPanUpKey: (key: string) => void;
  panDownKey: string;
  setPanDownKey: (key: string) => void;
  panLeftKey: string;
  setPanLeftKey: (key: string) => void;
  panRightKey: string;
  setPanRightKey: (key: string) => void;
  playlist: File[];
  setPlaylist: React.Dispatch<React.SetStateAction<File[]>>;
  currentTrackIndex: number;
  setCurrentTrackIndex: (idx: number) => void;
  setIsMusicPlaying: (playing: boolean) => void;
}

export function SettingsModal({
  isOpen,
  onClose,
  activeTab,
  setActiveTab,
  currentUser,
  onLogin,
  saveStatus,
  saveError,
  bgUrl,
  setBgUrl,
  bgDim,
  setBgDim,
  bgSize,
  setBgSize,
  toolbarColor: _toolbarColor,
  setToolbarColor: _setToolbarColor,
  ecoMode,
  setEcoMode,
  zoomInKey,
  setZoomInKey,
  zoomOutKey,
  setZoomOutKey,
  panUpKey,
  setPanUpKey,
  panDownKey,
  setPanDownKey,
  panLeftKey,
  setPanLeftKey,
  panRightKey,
  setPanRightKey,
  playlist,
  setPlaylist,
  currentTrackIndex,
  setCurrentTrackIndex,
  setIsMusicPlaying,
}: SettingsModalProps) {
  if (!isOpen) return null;

  const isBackendConnected = isTauriRuntime();

  const headerTitles: Record<string, { title: string; desc: string }> = {
    appearance: {
      title: 'TUỲ CHỈNH MÀN HÌNH',
      desc: 'Tùy chỉnh hình nền mixtape, ánh sáng fader và tương phản đen trắng cho toàn bộ không gian',
    },
    general: {
      title: 'PHẦN CỨNG & TỐI ƯU HIỆU NĂNG',
      desc: 'Quản trị hiệu năng phần cứng, bộ nhớ RAM và đồ họa Webview',
    },
    shortcuts: {
      title: 'NÚT TẮT & PHÍM THAO TÁC NHANH',
      desc: 'Gán các phím tắt phóng to, thu nhỏ và di chuyển canvas mượt mà',
    },
    music: {
      title: 'LƯU TRỮ NHẠC & THƯ VIỆN BEAT TAPE',
      desc: 'Quản lý kho nhạc beat cá nhân, tự động phát lặp và thư giãn',
    },
    account: {
      title: 'ACCOUNT & THÔNG TIN TÀI KHOẢN',
      desc: 'Quản lý tài khoản chủ không gian HTUNG và đồng bộ dữ liệu an toàn',
    },
  };

  const currentHeader = headerTitles[activeTab] || headerTitles.appearance;

  return (
    <div
      className="settings-overlay hiphop-overlay-backdrop animate-fade-in"
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="settings-modal hyper-glass-modal hiphop-glass-modal animate-scale-up">
        {/* CỘT SIDEBAR ĐIỀU HƯỚNG ĐƯỢC MEMOIZED */}
        <SettingsSidebar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          trackCount={playlist.length}
          isBackendConnected={isBackendConnected}
        />

        {/* NỘI DUNG CHÍNH */}
        <div className="settings-content hiphop-content">
          <header className="settings-header hiphop-header">
            <div className="header-text-group">
              <div className="header-title-row">
                <h3 className="settings-header-title font-mono">{currentHeader.title}</h3>
                <span className="live-dot" title="Live Engine" />
              </div>
              <p className="settings-header-desc">{currentHeader.desc}</p>
            </div>
            <button
              type="button"
              className="close-modal-btn hiphop-close-btn font-mono"
              onClick={onClose}
              title="Đóng bảng cài đặt"
            >
              ✕
            </button>
          </header>

          <div className="settings-scroll-area hiphop-scroll">
            {activeTab === 'appearance' && (
              <AppearanceTabContent
                bgUrl={bgUrl}
                setBgUrl={setBgUrl}
                bgDim={bgDim}
                setBgDim={setBgDim}
                bgSize={bgSize}
                setBgSize={setBgSize}
              />
            )}

            {activeTab === 'general' && (
              <GeneralTabContent
                ecoMode={ecoMode}
                setEcoMode={setEcoMode}
              />
            )}

            {activeTab === 'shortcuts' && (
              <ShortcutsTabContent
                zoomInKey={zoomInKey}
                setZoomInKey={setZoomInKey}
                zoomOutKey={zoomOutKey}
                setZoomOutKey={setZoomOutKey}
                panUpKey={panUpKey}
                setPanUpKey={setPanUpKey}
                panDownKey={panDownKey}
                setPanDownKey={setPanDownKey}
                panLeftKey={panLeftKey}
                setPanLeftKey={setPanLeftKey}
                panRightKey={panRightKey}
                setPanRightKey={setPanRightKey}
              />
            )}

            {activeTab === 'music' && (
              <MusicTabContent
                playlist={playlist}
                setPlaylist={setPlaylist}
                currentTrackIndex={currentTrackIndex}
                setCurrentTrackIndex={setCurrentTrackIndex}
                setIsMusicPlaying={setIsMusicPlaying}
              />
            )}

            {activeTab === 'account' && (
              <AccountTabContent
                currentUser={currentUser}
                onLogin={onLogin}
                isBackendConnected={isBackendConnected}
                saveStatus={saveStatus}
                saveError={saveError}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
