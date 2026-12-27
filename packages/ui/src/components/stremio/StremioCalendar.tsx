import { useMemo, useState } from 'react';
import { useStremioLibraryStore, type LibraryItem } from '../../stores/stremioLibraryStore';
import { useStremioWatchStore } from '../../stores/stremioWatchStore';
import type { StremioMeta, StremioVideo } from '../../types/stremio';
import { useStremioAddonStore } from '../../stores/stremioAddonStore';
import { fetchMeta } from '../../services/stremio-addon';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import { CatalogDialog } from '../common/CatalogDialog';
import { useUIStore } from '../../stores/uiStore';
import { calendarDay, calendarKey, calendarMonth as shiftMonth } from '../../utils/calendarDate';
import { calendarSections, releaseDate } from './calendarEpisodes';
import { formatDate } from '../../utils/dateTime';
import './StremioCalendar.css';

interface StremioCalendarProps {
  onItemClick: (meta: StremioMeta) => void;
}

interface CalendarEpisode {
  series: LibraryItem;
  video: StremioVideo;
  date: Date;
  watched: boolean;
}

function formatCalendarDate(date: Date): string {
  return formatDate(date, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function getDaysInMonth(year: number, month: number): Date[] {
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const days: Date[] = [];

  const startPad = firstDay.getDay();
  for (let i = startPad - 1; i >= 0; i--) {
    const d = new Date(year, month, -i);
    days.push(d);
  }

  for (let d = 1; d <= lastDay.getDate(); d++) {
    days.push(new Date(year, month, d));
  }

  const remaining = (7 - (days.length % 7)) % 7;
  for (let i = 1; i <= remaining; i++) {
    days.push(new Date(year, month + 1, i));
  }

  return days;
}

type ViewMode = 'calendar' | 'list';

export function StremioCalendar({ onItemClick }: StremioCalendarProps) {
  useTranslation();
  const library = useStremioLibraryStore((s) => s.library);
  const addons = useStremioAddonStore((s) => s.enabledAddons);
  const episodeProgress = useStremioWatchStore((s) => s.episodeProgress || {});

  const [viewMode, setViewMode] = useState<ViewMode>('calendar');
  const [month, setMonth] = useState(() => new Date());
  const calendarYear = month.getFullYear();
  const calendarMonth = month.getMonth();
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);
  const todayKey = calendarKey(new Date());

  const seriesItems = useMemo(() => library.filter((item) => item.type === 'series' && item.videos), [library]);

  const allEpisodes = useMemo(() => {
    const result: CalendarEpisode[] = [];
    for (const series of seriesItems) {
      for (const video of series.videos || []) {
        if (!video.released) continue;
        const d = releaseDate(video.released);
        if (isNaN(d.getTime())) continue;
        const watched = episodeProgress[video.id]?.finished ?? false;
        result.push({ series, video, date: d, watched });
      }
    }
    return result;
  }, [seriesItems, episodeProgress]);

  const episodesByDate = useMemo(() => {
    const map: Record<string, CalendarEpisode[]> = {};
    for (const ep of allEpisodes) {
      const key = calendarKey(ep.date);
      if (!map[key]) map[key] = [];
      map[key].push(ep);
    }
    return map;
  }, [allEpisodes]);

  const calendarDays = useMemo(
    () => getDaysInMonth(calendarYear, calendarMonth),
    [calendarYear, calendarMonth]
  );

  const handlePrevMonth = () => setMonth(current => shiftMonth(current, -1));
  const handleNextMonth = () => setMonth(current => shiftMonth(current, 1));
  const { todayEpisodes, thisWeekEpisodes, upcomingEpisodes, recentEpisodes } = useMemo(
    () => calendarSections(allEpisodes, calendarDay(todayKey)), [allEpisodes, todayKey],
  );

  const handleEpisodeClick = async ({ series, video }: CalendarEpisode) => {
    const addon = addons.find((a) => a.manifest.catalogs?.some((c) => c.type === 'series'));
    const fresh = addon ? await fetchMeta([addon], 'series', series.id).catch(() => null) : null;
    const meta = fresh ?? series;
    const selected = meta.videos?.find(v => v.id === video.id);
    if (selected) {
      useUIStore.setState({ stremioSelectedSeason: selected.season, stremioPreselectVideoId: selected.id });
    }
    setSelectedDay(null);
    onItemClick(meta);
  };

  const monthLabel = formatDate(new Date(calendarYear, calendarMonth), {
    month: 'long',
    year: 'numeric',
  });

  const renderEpisodeCard = (ep: CalendarEpisode) => (
    <button type="button"
      key={`${ep.series.id}:${ep.video.id}`}
      className={`stremio-cal-ep-card${ep.watched ? ' stremio-cal-ep-watched' : ''}`}
      onClick={() => handleEpisodeClick(ep)}
    >
      {ep.series.poster && (
        <img
          className="stremio-cal-ep-poster"
          src={ep.series.poster}
          alt=""
          loading="lazy"
        />
      )}
      <span className="stremio-cal-ep-info">
        <span className="stremio-cal-ep-series">{ep.series.name}</span>
        <span className="stremio-cal-ep-title">
          {ep.video.season !== undefined && ep.video.episode !== undefined
            ? `S${ep.video.season} E${ep.video.episode}`
            : ''}
          {ep.video.title ? ` - ${ep.video.title}` : ''}
        </span>
        {ep.watched && <span className="stremio-cal-ep-watched-label">{i18n.t('stremio:watchedLabel')}</span>}
      </span>
      <span className="stremio-cal-ep-date">{formatCalendarDate(ep.date)}</span>
    </button>
  );

  return (
    <div className="stremio-calendar">
      <div className="stremio-calendar-header">
        <h2 className="stremio-calendar-title">{i18n.t('stremio:calendar')}</h2>
        <div className="stremio-cal-view-toggle">
          <button
            className={`stremio-cal-view-btn${viewMode === 'calendar' ? ' active' : ''}`}
            aria-pressed={viewMode === 'calendar'}
            onClick={() => setViewMode('calendar')}
          >
            {i18n.t('stremio:calendar')}
          </button>
          <button
            className={`stremio-cal-view-btn${viewMode === 'list' ? ' active' : ''}`}
            aria-pressed={viewMode === 'list'}
            onClick={() => setViewMode('list')}
          >
            {i18n.t('sports:list')}
          </button>
        </div>
      </div>

      {allEpisodes.length === 0 ? (
        <div className="stremio-calendar-empty">
          Add series to your library to see upcoming episode air dates.
        </div>
      ) : (
        <div className="stremio-calendar-content">
          {viewMode === 'calendar' && (
            <div className="stremio-calendar-grid-section">
              <div className="stremio-cal-grid-header">
                <button className="stremio-cal-grid-nav" aria-label={i18n.t('sports:prevMonth')} onClick={handlePrevMonth}>‹</button>
                <span className="stremio-cal-grid-month" aria-live="polite">{monthLabel}</span>
                <button className="stremio-cal-grid-nav" aria-label={i18n.t('sports:nextMonth')} onClick={handleNextMonth}>›</button>
              </div>

              <div className="stremio-cal-weekdays">
                {calendarDays.slice(0, 7).map((day) => (
                  <div key={day.getDay()} className="stremio-cal-weekday">
                    {formatDate(day, { weekday: 'short' })}
                  </div>
                ))}
              </div>

              <div className="stremio-cal-grid">
                {calendarDays.map((date) => {
                  const dateKey = calendarKey(date);
                  const eps = episodesByDate[dateKey] ?? [];
                  const isCurrentMonth = date.getMonth() === calendarMonth;
                  const isTodayDate = todayKey === dateKey;

                  return (
                    <div
                      key={dateKey}
                      className={`stremio-cal-day${!isCurrentMonth ? ' other-month' : ''}${isTodayDate ? ' today' : ''}`}
                    >
                      {eps.length > 0 && (
                        <button className="stremio-cal-day-open" onClick={() => setSelectedDay(date)}
                          aria-label={`${formatCalendarDate(date)} · ${i18n.t('common:showAll')} (${eps.length})`} aria-haspopup="dialog">
                          {date.getDate()}<span>{eps.length}</span>
                        </button>
                      )}
                      <div className="stremio-cal-daynum">{date.getDate()}</div>
                      <div className="stremio-cal-daycontent">
                        {eps.slice(0, 3).map((ep) => (
                          <button type="button"
                            key={ep.video.id}
                            className={`stremio-cal-grid-ep${ep.watched ? ' watched' : ''}`}
                            onClick={() => handleEpisodeClick(ep)}
                            title={`${ep.series.name} S${ep.video.season ?? '?'}E${ep.video.episode ?? '?'}`}
                          >
                            <span className="stremio-cal-grid-ep-se">
                              S{ep.video.season ?? '?'}E{ep.video.episode ?? '?'}
                            </span>
                            <span className="stremio-cal-grid-ep-name">{ep.series.name}</span>
                          </button>
                        ))}
                        {eps.length > 3 && (
                          <button className="stremio-cal-grid-more" onClick={() => setSelectedDay(date)} aria-haspopup="dialog">
                            {i18n.t('common:showAll')} ({eps.length})
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {viewMode === 'list' && (
            <>
              {todayEpisodes.length + thisWeekEpisodes.length + upcomingEpisodes.length + recentEpisodes.length === 0 && (
                <div className="stremio-calendar-empty">{i18n.t('stremio:noResultsFound')}</div>
              )}
              {todayEpisodes.length > 0 && (
                <section className="stremio-cal-section">
                  <h3 className="stremio-cal-section-title">
                    Today
                    <span className="stremio-cal-section-count">{todayEpisodes.length}</span>
                  </h3>
                  <div className="stremio-cal-ep-list">
                    {todayEpisodes.map(renderEpisodeCard)}
                  </div>
                </section>
              )}

              {thisWeekEpisodes.length > 0 && (
                <section className="stremio-cal-section">
                  <h3 className="stremio-cal-section-title">
                    This Week
                    <span className="stremio-cal-section-count">{thisWeekEpisodes.length}</span>
                  </h3>
                  <div className="stremio-cal-ep-list">
                    {thisWeekEpisodes.map(renderEpisodeCard)}
                  </div>
                </section>
              )}

              {upcomingEpisodes.length > 0 && (
                <section className="stremio-cal-section">
                  <h3 className="stremio-cal-section-title">
                    Upcoming
                    <span className="stremio-cal-section-count">{upcomingEpisodes.length}</span>
                  </h3>
                  <div className="stremio-cal-ep-list">
                    {upcomingEpisodes.map(renderEpisodeCard)}
                  </div>
                </section>
              )}

              {recentEpisodes.length > 0 && (
                <section className="stremio-cal-section">
                  <h3 className="stremio-cal-section-title">
                    Recently Aired
                    <span className="stremio-cal-section-count">{recentEpisodes.length}</span>
                  </h3>
                  <div className="stremio-cal-ep-list">
                    {recentEpisodes.map(renderEpisodeCard)}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}
      {selectedDay && (
        <CatalogDialog className="stremio-cal-dialog" label={formatCalendarDate(selectedDay)} onDismiss={() => setSelectedDay(null)}>
          <div className="stremio-cal-dialog-header">
            <h3>{formatCalendarDate(selectedDay)}</h3>
            <button type="button" aria-label={i18n.t('common:close')} onClick={() => setSelectedDay(null)}>×</button>
          </div>
          <div className="stremio-cal-ep-list">
            {episodesByDate[calendarKey(selectedDay)]?.map(renderEpisodeCard)}
          </div>
        </CatalogDialog>
      )}
    </div>
  );
}
