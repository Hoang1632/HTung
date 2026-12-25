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
  const [activeTab, setActiveTab] = useState<'stations' | 'apple' | 'youtube' | 'local'>('stations');
  const [activeMood, setActiveMood] = useState('lofi');
  const [volume, setVolume] = useState(70);
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (currentTrack) {
      const url = URL.createObjectURL(currentTrack);
      audio.src = url;
      audio.load();
      audio.volume = volume / 100;
      audio.play().catch((e) => {
        console.error('Auto-play error:', e);
        setIsPlaying(false);
      });
      return () => {
        audio.pause();
        URL.revokeObjectURL(url);
      };
    } else {
      audio.pause();
      audio.removeAttribute('src');
    }
  }, [currentTrack, volume, setIsPlaying]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume / 100;
    }
  }, [volume]);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio && audio.src) {
      if (isPlaying && audio.paused) {
        audio.play().catch((e) => {
          console.error('Play error:', e);
          setIsPlaying(false);
        });
      } else if (!isPlaying && !audio.paused) {
        audio.pause();
      }
    }
  }, [isPlaying, setIsPlaying]);

  const togglePlay = () => {
    if (audioRef.current && audioRef.current.src) {
      setIsPlaying(!isPlaying);
    } else {
      onOpenSettings();
    }
  };

  const handleTimeUpdate = () => {
    if (audioRef.current) {
      const p = (audioRef.current.currentTime / audioRef.current.duration) * 100;
      setProgress(isNaN(p) ? 0 : p);
    }
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (audioRef.current && audioRef.current.duration) {
      const rect = e.currentTarget.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const percentage = clickX / rect.width;
      audioRef.current.currentTime = percentage * audioRef.current.duration;
      setProgress(percentage * 100);
    }
  };

  const trackTitle = currentTrack
    ? currentTrack.name.replace(/\.[^/.]+$/, '')
    : activeMood
    ? `${activeMood.toUpperCase()} Stream`
    : 'Fluid';

  const spectrumHeights = [
    30, 45, 60, 85, 70, 95, 100, 75, 60, 40, 55, 80, 90, 65, 50, 70, 85, 60, 45, 30, 50, 75, 60, 35,
  ];

  if (!isExpanded) {
    return (
      <div className="music-player compact-pill" onClick={() => setIsExpanded(true)} title="Bấm để mở rộng Player">
        <audio
          ref={audioRef}
          onTimeUpdate={handleTimeUpdate}
          onEnded={onNext}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
        />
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
          className="expand-card-btn"
          onClick={(e) => {
            e.stopPropagation();
            setIsExpanded(true);
          }}
        >
          ⤢
        </button>
      </div>
    );
  }

  return (
    <div className="music-card-widget">
      <audio
        ref={audioRef}
        onTimeUpdate={handleTimeUpdate}
        onEnded={onNext}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onError={() => setIsPlaying(false)}
      />

      {/* Tiêu đề widget */}
      <div className="music-card-header">
        <div className="music-card-title">
          <span className="player-icon">🔊</span> Player <span className="player-author">· benplaz</span>
        </div>
        <div className="music-card-actions" onMouseDown={(e) => e.stopPropagation()}>
          <button className="card-act-btn" onClick={onOpenSettings} title="Mở kho nhạc">
            ⚙
          </button>
          <button className="card-act-btn" onClick={onClose || (() => setIsExpanded(false))} title="Đóng cửa sổ">
            ×
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="music-card-tabs">
        <button className={`m-tab ${activeTab === 'stations' ? 'active' : ''}`} onClick={() => setActiveTab('stations')}>
          Stations
        </button>
        <button className={`m-tab ${activeTab === 'apple' ? 'active' : ''}`} onClick={() => setActiveTab('apple')}>
          Apple Music
        </button>
        <button className={`m-tab ${activeTab === 'youtube' ? 'active' : ''}`} onClick={() => setActiveTab('youtube')}>
          YouTube
        </button>
      </div>

      {/* Track Row */}
      <div className="music-track-row">
        <button className="music-play-btn" onClick={togglePlay} title={isPlaying ? 'Tạm dừng' : 'Phát nhạc'}>
          {isPlaying ? '❚❚' : '▶'}
        </button>
        <div className="music-track-meta">
          <div className="music-track-title">{trackTitle}</div>
          <div className="music-track-sub">—</div>
        </div>
      </div>

      {/* Sóng âm Spectrum Visualizer */}
      <div className="music-spectrum" onClick={handleSeek}>
        {spectrumHeights.map((h, i) => (
          <div
            key={i}
            className={`spectrum-bar ${isPlaying ? 'playing' : ''}`}
            style={{
              height: `${isPlaying ? h : Math.max(20, h * 0.35)}%`,
              animationDelay: `${(i * 0.08) % 1.2}s`,
            }}
          />
        ))}
      </div>

      {/* Mood tags */}
      <div className="music-tags">
        {['lofi', 'jazz', 'ambient', 'chill', 'beats', 'piano'].map((mood) => (
          <button
            key={mood}
            className={`mood-tag ${activeMood === mood ? 'active' : ''}`}
            onClick={() => setActiveMood(mood)}
          >
            {mood}
          </button>
        ))}
      </div>

      {/* Thanh tìm kiếm & Âm lượng */}
      <div className="music-bottom-row">
        <button className="music-search-btn" onClick={onOpenSettings} title="Tìm kiếm / Thêm file nhạc">
          🔍
        </button>
        <div className="music-vol-wrapper">
          <span className="vol-icon">🔊</span>
          <input
            type="range"
            min="0"
            max="100"
            value={volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            className="vol-slider"
          />
          <span className="vol-text">{volume}</span>
        </div>
      </div>
    </div>
  );
};
