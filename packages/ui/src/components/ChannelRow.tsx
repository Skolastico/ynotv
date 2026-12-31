import { ViewerTargets } from './ViewerTargets';
import { WatchlistMark } from './WatchlistMark';
import { channelChoices } from '../utils/channelQuality';
import { memo, useMemo, useState, useCallback } from 'react';
import i18n from '../i18n';
import { ProgramBlock, EmptyProgramBlock } from './ProgramBlock';
import { ProgramContextMenu } from './ProgramContextMenu';
import { ChannelContextMenu } from './ChannelContextMenu';
import { FavoriteButton } from './FavoriteButton';
import { MetadataBadge } from './MetadataBadge';
import { RecordingIndicator } from './RecordingIndicator';
import { addToRecentChannels } from '../utils/recentChannels';
import { ChannelLogo } from './ChannelLogo';
import type { StoredChannel, StoredProgram } from '../db';
import { normalizeBoolean } from '../utils/db-helpers';
import { useSettingsStore } from '../stores/settingsStore';
import type { RecordingInfo } from '../hooks/useActiveRecordings';

// Channel column width is controlled via CSS custom property for resizability

interface ChannelRowProps {
  channel: StoredChannel;
  index: number;
  sortOrder: 'alphabetical' | 'number' | 'provider';
  programs: StoredProgram[];
  windowStart: Date;
  windowEnd: Date;
  pixelsPerHour: number;
  visibleHours: number;
  onPlay: () => void;
  onPlayVariant?: (channel: StoredChannel) => void;
  onPlayCatchup?: (channel: StoredChannel, programTitle: string, startTimeMs: number, durationMinutes: number, programDesc?: string) => void;
  onFavoriteToggle?: () => void;
  categoryId?: string | null;
  activeRecordings?: RecordingInfo[];
  currentLayout?: string;
  onSendToSlot?: (slotId: number, channel: StoredChannel) => void;
  onPlayInPopout?: (channel: StoredChannel) => void;
  onPlayInExternal?: (channel: StoredChannel) => void;
  isCurrentlyPlaying?: boolean;
  showPlaylistName?: boolean;
  sourceNames?: Map<string, string>;
  epgMetadataBadgeResolution?: boolean;
  epgMetadataBadgeFps?: boolean;
  epgMetadataBadgeSound?: boolean;
  epgMetadataBadgeBitrate?: boolean;
  epgMetadataBadgeAudioBitrate?: boolean;
  altView?: boolean;
  currentTime?: Date | number;
}

export interface CurrentProgramInfo {
  program: StoredProgram;
  startMs: number;
  endMs: number;
  pct: number;
}

export function getCurrentProgramInfo(programs: StoredProgram[], currentTimeMs: number = Date.now()): CurrentProgramInfo | null {
  if (!programs || programs.length === 0) return null;
  const now = currentTimeMs;
  for (const p of programs) {
    const s = p.start instanceof Date ? p.start.getTime() : new Date(p.start).getTime();
    const e = p.end instanceof Date ? p.end.getTime() : new Date(p.end).getTime();
    if (Number.isFinite(s) && Number.isFinite(e) && s <= now && e > now) {
      const pct = e > s ? Math.max(0, Math.min(100, ((now - s) / (e - s)) * 100)) : 0;
      return { program: p, startMs: s, endMs: e, pct };
    }
  }
  return null;
}

export const ChannelRow = memo(function ChannelRow({
  channel,
  index,
  programs,
  windowStart,
  windowEnd,
  pixelsPerHour,
  visibleHours,
  onPlay,
  onPlayVariant,
  onPlayCatchup,
  onFavoriteToggle,
  categoryId,
  activeRecordings = [],
  currentLayout,
  onSendToSlot,
  onPlayInPopout,
  onPlayInExternal,
  isCurrentlyPlaying,
  showPlaylistName,
  sourceNames,
  epgMetadataBadgeResolution,
  epgMetadataBadgeFps,
  epgMetadataBadgeSound,
  epgMetadataBadgeBitrate,
  epgMetadataBadgeAudioBitrate,
  altView,
  currentTime,
}: ChannelRowProps) {
  // Per-source logo overrides are read straight from the store so changes
  // apply live without re-running the channel query.
  const sourceLogoDisplayOverrides = useSettingsStore((s) => s.sourceLogoDisplayOverrides);
  const sourceLogoBackgroundOverrides = useSettingsStore((s) => s.sourceLogoBackgroundOverrides);
  // Context menu state
  const [contextMenu, setContextMenu] = useState<{ program: StoredProgram; x: number; y: number } | null>(null);
  const [channelContextMenu, setChannelContextMenu] = useState<{ x: number; y: number } | null>(null);

  // Show metadata badges in the 3-column strip row (3rd line under the channel
  // name + current program) only when at least one badge is enabled.
  const showAltMetadata = altView && Boolean(
    epgMetadataBadgeResolution || epgMetadataBadgeFps || epgMetadataBadgeSound ||
    epgMetadataBadgeBitrate || epgMetadataBadgeAudioBitrate
  );

  // Normalize the is_favorite value (SQLite stores BOOLEAN as 0/1)
  const isFavorite = normalizeBoolean(channel.is_favorite);

  // Display name is already filtered at the data level (useChannels hook).
  const choices = channelChoices(channel);
  const channelDisplayName = channel.alias || channel.name;
  // Surface which filter words were applied so users can see why a name looks trimmed.
  const channelTitle = channel.applied_filter_words && channel.applied_filter_words.length > 0
    ? `${channelDisplayName}\n${i18n.t('settings:channelManager.filterWords')}: ${channel.applied_filter_words.join(', ')}`
    : channelDisplayName;

  // Channel name is already filtered at the data level (useChannels hook)
  // No need to apply filter words here anymore

  // Alternate view: the single program currently airing, shown instead of the
  // full horizontal grid cells. Picked in JS from the same per-channel program
  // array the grid renders, so it shares the grid's memoized data and never
  // issues an extra query or re-runs on scroll.
  const currentProgramInfo = useMemo(() => {
    if (!altView) return null;
    const nowMs = currentTime instanceof Date ? currentTime.getTime() : (typeof currentTime === 'number' ? currentTime : Date.now());
    return getCurrentProgramInfo(programs, nowMs);
  }, [altView, programs, currentTime]);

  const programTooltip = currentProgramInfo
    ? [currentProgramInfo.program.title, currentProgramInfo.program.subtitle, currentProgramInfo.program.description]
        .filter(Boolean).join('\n')
    : undefined;

  // Check if this channel is being recorded
  const isRecording = useMemo(() => {
    return activeRecordings.some(r =>
      r.channelId === channel.stream_id && r.isRecording
    );
  }, [activeRecordings, channel.stream_id]);

  // Check if a program is scheduled to be recorded
  const isProgramScheduled = useCallback((program: StoredProgram): boolean => {
    const progStartMs = program.start instanceof Date ? program.start.getTime() : new Date(program.start).getTime();
    const progEndMs = program.end instanceof Date ? program.end.getTime() : new Date(program.end).getTime();
    return activeRecordings.some(r =>
      r.channelId === channel.stream_id &&
      r.startTime <= Math.floor(progEndMs / 1000) &&
      r.endTime >= Math.floor(progStartMs / 1000)
    );
  }, [activeRecordings, channel.stream_id]);

  // Handle context menu on programs
  function handleContextMenu(e: React.MouseEvent, program: StoredProgram) {
    e.preventDefault();
    e.stopPropagation();

    setContextMenu({
      program,
      x: e.clientX,
      y: e.clientY,
    });
  }

  // Handle context menu on channel
  function handleChannelContextMenu(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();

    setChannelContextMenu({
      x: e.clientX,
      y: e.clientY,
    });
  }

  const isPlaylistNameShown = Boolean(showPlaylistName);
  const isBitrateBadgeShown = Boolean(epgMetadataBadgeBitrate || epgMetadataBadgeAudioBitrate);
  const showMultiviewButtons = Boolean(onSendToSlot && currentLayout && currentLayout !== 'main');



  return (
    <div className={`guide-channel-row ${isCurrentlyPlaying ? 'currently-playing' : ''} ${isPlaylistNameShown ? 'has-playlist-name' : ''} ${isBitrateBadgeShown ? 'has-bitrate-badge' : ''} ${showMultiviewButtons ? 'has-multiview-buttons' : ''} ${altView ? 'alt-mode' : ''}`}>
      {/* Channel info column */}
      <div
        className={`guide-channel-info guide-channel-item ${isRecording ? 'is-recording' : ''} ${isPlaylistNameShown ? 'has-playlist-name' : ''} ${isBitrateBadgeShown ? 'has-bitrate-badge' : ''} ${showMultiviewButtons ? 'has-multiview-buttons' : ''} ${altView ? 'alt-mode' : ''}`}
        data-stream-id={channel.stream_id}
        data-index={index}
        title={programTooltip}
        style={altView
          ? { width: '100%', minWidth: 0, maxWidth: '100%', flex: '1 1 auto' }
          : {
              width: 'var(--epg-channel-column-width, 264px)',
              minWidth: 'var(--epg-channel-column-width, 264px)',
              maxWidth: 'var(--epg-channel-column-width, 264px)'
            }}
        onClick={onPlay}
        onContextMenu={handleChannelContextMenu}
        tabIndex={0}
        role="button"
        aria-label={channelTitle}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (!e.repeat) onPlay();
          }
        }}
      >
        {!altView && isRecording && (
          <div className="channel-recording-indicator">
            <RecordingIndicator size="small" />
          </div>
        )}
        <FavoriteButton
          streamId={channel.stream_id}
          isFavorite={isFavorite}
          onToggle={onFavoriteToggle}
        />
        <ChannelLogo
          src={channel.stream_icon}
          name={channelDisplayName}
          className="guide-channel-logo"
          background={channel.logo_background as 'auto' | 'light' | 'dark' | undefined}
          defaultBackground={sourceLogoBackgroundOverrides[channel.source_id]}
          padding={channel.logo_padding as 'default' | 'none' | undefined}
          shape={sourceLogoDisplayOverrides[channel.source_id]}
        />
        {choices && onPlayVariant && (
          <select className="guide-quality-picker" value=""
            title={i18n.t('settings:livetv.resolution')}
            aria-label={channelDisplayName + ' · ' + i18n.t('settings:livetv.resolution')}
            onClick={e => e.stopPropagation()}
            onKeyDown={e => e.stopPropagation()}
            onChange={event => {
              const pick = choices.find(item => item.channel.stream_id === event.target.value);
              if (pick) onPlayVariant(pick.channel);
            }}>
            <option value="" disabled>{choices.length}×</option>
            {choices.map(({ channel: item, label }) => (
              <option key={item.stream_id} value={item.stream_id}>{label}</option>
            ))}
          </select>
        )}
        <div className="guide-channel-name-container">
          <span className="guide-channel-name" title={programTooltip ? channelTitle + '\n' + programTooltip : channelTitle}>
            {channelDisplayName}
            {(Boolean(channel.tv_archive) || channel.tv_archive === 1) && (
              <span style={{ color: '#e5a00d', marginLeft: '4px', fontSize: '1.1em', verticalAlign: 'middle' }}>↺</span>
            )}
            {channel.is_adult && (
              <span className="adult-badge" title={i18n.t('live:adultChannel')} style={{
                backgroundColor: 'rgba(220, 53, 69, 0.85)',
                color: '#fff',
                fontSize: '0.65em',
                fontWeight: 700,
                padding: '1px 4px',
                borderRadius: '3px',
                marginLeft: '5px',
                verticalAlign: 'middle',
                letterSpacing: '0.3px',
                lineHeight: 1,
                display: 'inline-block',
              }}>18+</span>
            )}
          </span>
          {altView ? (
            <>
              {currentProgramInfo ? (
                <span className="guide-channel-alt-program-title" title={programTooltip}>
                  <WatchlistMark channelId={channel.stream_id} programId={currentProgramInfo.program.id} />
                  {currentProgramInfo.program.title}
                </span>
              ) : (
                <span className="guide-channel-alt-no-program">
                  {i18n.t('common:noProgramInfo', { defaultValue: 'No Program Information' })}
                </span>
              )}
              {/* Playlist/source name line, matching the non-3-column rows:
                  shown under the program title when the show-source toggle is on. */}
              {isPlaylistNameShown && (
                <span
                  className="guide-channel-playlist-name"
                  title={channel.source_category_display || channel.source_name || sourceNames?.get(channel.source_id) || channel.source_id}
                >
                  {channel.source_category_display || channel.source_name || sourceNames?.get(channel.source_id) || channel.source_id}
                </span>
              )}
            </>
          ) : isPlaylistNameShown && (
            <span
              className="guide-channel-playlist-name"
              title={channel.source_category_display || channel.source_name || sourceNames?.get(channel.source_id) || channel.source_id}
            >
              {channel.source_category_display || channel.source_name || sourceNames?.get(channel.source_id) || channel.source_id}
            </span>
          )}
          {showAltMetadata && (
            <div className="guide-channel-alt-metadata">
              <MetadataBadge
                streamId={channel.stream_id}
                variant="detailed"
                showResolution={epgMetadataBadgeResolution}
                showFps={epgMetadataBadgeFps}
                showSound={epgMetadataBadgeSound}
                showBitrate={epgMetadataBadgeBitrate}
                showAudioBitrate={epgMetadataBadgeAudioBitrate}
              />
            </div>
          )}
        </div>
        {!altView && showMultiviewButtons && (
          <ViewerTargets layout={currentLayout} play={id => {
            if (id === 1) onPlay();
            else { onSendToSlot?.(id, channel); addToRecentChannels(channel); }
          }} />
        )}
        {!altView && (
        <div className="channel-row-metadata">
          <MetadataBadge
            streamId={channel.stream_id}
            variant="detailed"
            showResolution={epgMetadataBadgeResolution}
            showFps={epgMetadataBadgeFps}
            showSound={epgMetadataBadgeSound}
            showBitrate={epgMetadataBadgeBitrate}
            showAudioBitrate={epgMetadataBadgeAudioBitrate}
          />
        </div>
        )}
      </div>

      {/* Program grid — or, in the alternate view, a thin progress bar at the bottom of the row */}
      {altView ? (
        <div className="guide-channel-alt-progress-track">
          <div
            className="guide-channel-alt-progress-fill"
            style={{ width: `${currentProgramInfo?.pct ?? 0}%` }}
          />
        </div>
      ) : (
      <div className="guide-program-grid">
        {programs.length > 0 ? (
          programs.map((program, index, arr) => {
            // Check if this specific program is being recorded or scheduled
            // Use programStartTime/programEndTime for precise matching (without padding)
            const progStartMs = program.start instanceof Date ? program.start.getTime() : new Date(program.start).getTime();
            const originalEndMs = program.end instanceof Date ? program.end.getTime() : new Date(program.end).getTime();
            
            let progEndMs = originalEndMs;
            if (index < arr.length - 1) {
              const nextProgram = arr[index + 1];
              const nextStartMs = nextProgram.start instanceof Date ? nextProgram.start.getTime() : new Date(nextProgram.start).getTime();
              if (progEndMs > nextStartMs) {
                progEndMs = nextStartMs;
              }
            }

            const clampedProgram = progEndMs !== originalEndMs ? { ...program, end: new Date(progEndMs) } : program;

            const progStartSec = Math.floor(progStartMs / 1000);
            const progEndSec = Math.floor(originalEndMs / 1000);

            const matchingRecording = activeRecordings.find(r =>
              r.channelId === channel.stream_id &&
              // Match based on program times (without padding) for precise program matching
              r.programStartTime <= progEndSec &&
              r.programEndTime >= progStartSec &&
              // Also verify the recording actually overlaps with this program
              r.startTime < progEndSec &&
              r.endTime > progStartSec
            );
            const isProgramRecording = matchingRecording?.isRecording ?? false;
            const isProgramScheduled = matchingRecording?.isScheduled ?? false;
            const isCatchupAvailable = Boolean(channel.tv_archive) || channel.tv_archive === 1;

            return (
              <ProgramBlock
                key={program.id}
                program={clampedProgram}
                channel={channel}
                windowStart={windowStart}
                windowEnd={windowEnd}
                pixelsPerHour={pixelsPerHour}
                onClick={onPlay}
                onPlayCatchup={onPlayCatchup}
                onContextMenu={(e) => handleContextMenu(e, program)}
                isRecording={isProgramRecording}
                isScheduled={isProgramScheduled}
                isCatchupAvailable={isCatchupAvailable}
              />
            );
          })
        ) : (
          <EmptyProgramBlock pixelsPerHour={pixelsPerHour} visibleHours={visibleHours} />
        )}
      </div>
      )}

      {/* Program Context Menu */}
      {contextMenu && (
        <ProgramContextMenu
          program={contextMenu.program}
          sourceId={channel.source_id}
          channelId={channel.stream_id}
          channelName={channel.name}
          position={{ x: contextMenu.x, y: contextMenu.y }}
          onClose={() => setContextMenu(null)}
          isCatchupAvailable={Boolean(channel.tv_archive) || channel.tv_archive === 1}
        />
      )}

      {/* Channel Context Menu */}
      {channelContextMenu && (
        <ChannelContextMenu
          channel={channel}
          position={{ x: channelContextMenu.x, y: channelContextMenu.y }}
          onClose={() => setChannelContextMenu(null)}
          currentLayout={currentLayout}
          onSendToSlot={onSendToSlot}
          onPlayInPopout={onPlayInPopout}
          onPlayInExternal={onPlayInExternal}
        />
      )}
    </div>
  );
});
