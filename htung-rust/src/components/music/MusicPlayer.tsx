import React, { useState, useEffect, useRef } from 'react';

export type MusicPlayerProps = {
  currentTrack: File | null;
  isPlaying: boolean;
  setIsPlaying: (val: boolean) => void;
  onNext: () => void;
  onOpenSettings: () => void;
  onClose?: () => void;
};

export const MusicPlayer = ({
  currentTrack,
  isPlaying,
  setIsPlaying,
  onNext,
  onOpenSettings,
  onClose,
}: MusicPlayerProps) => {
  const [progress, setProgress] = useState(0);
  const [isExpanded, setIsExpanded] = useState(true);
  const [volume, setVolume] = useState(70);
  const audioRef = useRef<HTMLAudioElement>(null);
  const volumeRef = useRef(volume);
  const isPlayingRef = useRef(isPlaying);
  const setIsPlayingRef = useRef(setIsPlaying);

  volumeRef.current = volume;
  isPlayingRef.current = isPlaying;
  setIsPlayingRef.current = setIsPlaying;

  // [P2-14] Tải ObjectURL CHỈ KHI currentTrack thay đổi.
  // Không đưa `volume` vào dependency để chỉnh âm lượng KHÔNG reset currentTime hoặc tự phát khi đang pause.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (currentTrack) {
      const url = URL.createObjectURL(currentTrack);
      audio.src = url;
      audio.load();
      audio.volume = volumeRef.current / 100;
      setProgress(0);

      if (isPlayingRef.current) {
        audio.play().catch((e) => {
          console.error('Auto-play error:', e);
          setIsPlayingRef.current(false);
        });
      }

      return () => {
        audio.pause();
        URL.revokeObjectURL(url);
      };
    } else {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      setProgress(0);
    }
  }, [currentTrack]);

  // Chỉnh âm lượng độc lập — giữ nguyên vị trí phát (currentTime) và trạng thái play/pause
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = Math.min(1, Math.max(0, volume / 100));
    }
  }, [volume]);

  // Đồng bộ play/pause
  useEffect(() => {
    const audio = audioRef.current;
    if (audio && audio.src) {
      if (isPlaying && audio.paused) {
        audio.play().catch((e) => {
          console.error('Play error:', e);
          setIsPlayingRef.current(false);
        });
      } else if (!isPlaying && !audio.paused) {
        audio.pause();
      }
    }
  }, [isPlaying]);

  const togglePlay = () => {
    if (audioRef.current && audioRef.current.src) {
      setIsPlaying(!isPlaying);
    } else {
      onOpenSettings();
    }
  };

  const handleTimeUpdate = () => {
    const audio = audioRef.current;
    if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
      const p = (audio.currentTime / audio.duration) * 100;
      setProgress(Number.isFinite(p) ? p : 0);
    }
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    const audio = audioRef.current;
    if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
      const rect = e.currentTarget.getBoundingClientRect();
      const clickX = Math.min(rect.width, Math.max(0, e.clientX - rect.left));
      const percentage = clickX / rect.width;
      audio.currentTime = percentage * audio.duration;
      setProgress(percentage * 100);
    }
  };

  const handleCloseWidget = () => {
    // Rõ ràng hành vi đóng widget: ẩn giao diện (nhạc cục bộ vẫn giữ trạng thái hiện tại, có thể bấm 🔊 để mở lại)
    if (onClose) onClose();
    else setIsExpanded(false);
  };

  const trackTitle = currentTrack
    ? currentTrack.name.replace(/\.[^/.]+$/, '')
    : 'Chưa chọn tệp nhạc cục bộ';

  const spectrumHeights = [
    30, 45, 60, 85, 70, 95, 100, 75, 60, 40, 55, 80, 90, 65, 50, 70, 85, 60, 45, 30, 50, 75, 60, 35,
  ];

  // Giữ duy nhất 1 phần tử <audio> cố định để thu gọn/mở rộng widget không reset bài đang phát
  return (
    <>
      <audio
        ref={audioRef}
        onTimeUpdate={handleTimeUpdate}
        onEnded={onNext}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onError={() => setIsPlaying(false)}
      />

      {!isExpanded ? (
        <div
          className="music-player compact-pill"
          onClick={() => setIsExpanded(true)}
          title="Bấm để mở rộng trình phát nhạc cục bộ"
        >
          <div className={`vinyl-record ${isPlaying ? 'spinning' : ''}`}>
            <div className="vinyl-inner"></div>
          </div>
          <div className="music-info">
            <span className="song-name">{trackTitle}</span>
            <div className="progress-bar-container" style={{ height: '3px', marginTop: '3px' }}>
              <div className="progress-bar" style={{ width: `${progress}%`, height: '100%', background: '#ff6b35' }} />
            </div>
          </div>
          <button
            type="button"
            className="expand-card-btn"
            aria-label="Mở rộng trình phát nhạc"
            onClick={(e) => {
              e.stopPropagation();
              setIsExpanded(true);
            }}
          >
            ⤢
          </button>
        </div>
      ) : (
        <div className="music-card-widget">
          {/* Tiêu đề widget */}
          <div className="music-card-header">
            <div className="music-card-title">
              <span className="player-icon">🔊</span> Nhạc Cục Bộ{' '}
              <span className="player-author">· phiên hiện tại</span>
            </div>
            <div className="music-card-actions" onMouseDown={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="card-act-btn"
                onClick={onOpenSettings}
                aria-label="Mở danh sách tệp nhạc cục bộ"
                title="Thêm hoặc quản lý tệp nhạc trong phiên này"
              >
                ⚙
              </button>
              <button
                type="button"
                className="card-act-btn"
                onClick={handleCloseWidget}
                aria-label="Ẩn cửa sổ trình phát nhạc"
                title="Ẩn widget nhạc (bấm biểu tượng loa ở thanh trái để mở lại)"
              >
                ×
              </button>
            </div>
          </div>

          {/* Tabs: Minh bạch nguồn đang hỗ trợ & nguồn sắp mở (P2-14) */}
          <div className="music-card-tabs" role="tablist" aria-label="Nguồn phát nhạc">
            <button type="button" role="tab" aria-selected={true} className="m-tab active">
              Tệp máy tính
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={false}
              disabled
              className="m-tab disabled"
              title="Đài phát trực tuyến chưa tích hợp trong phiên bản cục bộ này"
              style={{ opacity: 0.45, cursor: 'not-allowed' }}
            >
              Stations (Sắp mở)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={false}
              disabled
              className="m-tab disabled"
              title="Stream ngoài chưa tích hợp trong phiên bản cục bộ này"
              style={{ opacity: 0.45, cursor: 'not-allowed' }}
            >
              YouTube (Sắp mở)
            </button>
          </div>

          {/* Track Row */}
          <div className="music-track-row">
            <button
              type="button"
              className="music-play-btn"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Tạm dừng nhạc' : 'Phát nhạc'}
              title={currentTrack ? (isPlaying ? 'Tạm dừng' : 'Phát nhạc') : 'Bấm để chọn tệp nhạc từ máy'}
            >
              {isPlaying ? '❚❚' : '▶'}
            </button>
            <div className="music-track-meta">
              <div className="music-track-title" title={trackTitle}>
                {trackTitle}
              </div>
              <div className="music-track-sub">
                {currentTrack
                  ? isPlaying
                    ? 'Đang phát tệp cục bộ (chỉ lưu trong phiên)'
                    : 'Đang tạm dừng (giữ vị trí khi chỉnh âm lượng)'
                  : 'Playlist chỉ lưu trong phiên · bấm ⚙ để thêm MP3/WAV'}
              </div>
            </div>
          </div>

          {/* Thanh tiến trình & Sóng âm có thể tua (Seek) */}
          <div
            className="music-spectrum"
            onClick={handleSeek}
            role="slider"
            aria-label="Tiến độ phát nhạc"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress)}
            title="Bấm để tua bài nhạc"
          >
            {spectrumHeights.map((h, i) => {
              const barPct = ((i + 1) / spectrumHeights.length) * 100;
              const isPassed = currentTrack !== null && barPct <= progress;
              return (
                <div
                  key={i}
                  className={`spectrum-bar ${isPlaying ? 'playing' : ''}`}
                  style={{
                    height: `${isPlaying ? h : Math.max(20, h * 0.35)}%`,
                    animationDelay: `${(i * 0.08) % 1.2}s`,
                    opacity: isPassed ? 1 : 0.45,
                  }}
                />
              );
            })}
          </div>

          {/* Thanh chọn tệp & Âm lượng độc lập */}
          <div className="music-bottom-row">
            <button
              type="button"
              className="music-search-btn"
              onClick={onOpenSettings}
              aria-label="Thêm tệp nhạc cục bộ"
              title="Thêm tệp nhạc từ máy tính"
            >
              📂
            </button>
            <div className="music-vol-wrapper">
              <span className="vol-icon" aria-hidden="true">🔊</span>
              <input
                type="range"
                min="0"
                max="100"
                value={volume}
                aria-label="Âm lượng"
                onChange={(e) => setVolume(Number(e.target.value))}
                className="vol-slider"
              />
              <span className="vol-text">{volume}</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
