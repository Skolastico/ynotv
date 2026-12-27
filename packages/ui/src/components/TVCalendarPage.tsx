import { invoke } from '@tauri-apps/api/core';
import { useEffect, useMemo, useState, useRef } from 'react';
import './TVCalendarPage.css';
import { ShowDetailsModal } from './ShowDetailsModal';
import { DialogSurface } from './common/DialogSurface';
import { matchesSearch } from '../utils/searchNormalization';
import { TVCalendarTab } from './settings/TVCalendarTab';
import { db, addTvEpisodeToWatchlist, clearAutoAddedEpisodesForShow, type StoredChannel, type AutoAddEpisode } from '../db';
import { useEpgClockFormat } from '../stores/uiStore';
import { useTranslation } from 'react-i18next';
import i18n, { translateNativeError } from '../i18n';
import { formatTime, formatDate } from '../utils/dateTime';
import { episodeStart, upcomingBroadcasts } from './TVCalendarEpisodes';
import { calendarDay, calendarKey, calendarMonth } from '../utils/calendarDate';

const WEEKDAY_KEYS: Record<string, 'weekdaySun' | 'weekdayMon' | 'weekdayTue' | 'weekdayWed' | 'weekdayThu' | 'weekdayFri' | 'weekdaySat'> = {
  Sun: 'weekdaySun', Mon: 'weekdayMon', Tue: 'weekdayTue', Wed: 'weekdayWed', Thu: 'weekdayThu', Fri: 'weekdayFri', Sat: 'weekdaySat',
};

// Cache storage key for localStorage
const CACHE_STORAGE_KEY = 'tvmaze_episode_cache';

// Load cache from localStorage
const loadCacheFromStorage = (): Record<number, EpisodeCache> => {
  try {
    const stored = localStorage.getItem(CACHE_STORAGE_KEY);
    if (stored) {
      return JSON.parse(stored);
    }
  } catch (e) {
    console.error('[TVCalendarPage] Failed to load cache from storage:', e);
  }
  return {};
};

// Save cache to localStorage
const saveCacheToStorage = (cache: Record<number, EpisodeCache>) => {
  try {
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(cache));
  } catch (e) {
    console.error('[TVCalendarPage] Failed to save cache to storage:', e);
  }
};

// Global cache for TVMaze API responses - persists across component unmounts
interface EpisodeCache {
  episodes: UpcomingEpisode[];
  nextAirDate: string | null;
  lastFetched: number;
}
const globalEpisodeCache: Record<number, EpisodeCache> = loadCacheFromStorage();

// Rate limiting state - global to persist across unmounts
const apiCallQueue: (() => Promise<void>)[] = [];
const apiCallTimes: number[] = [];
let processingQueue = false;

// Types
interface CalendarEpisode {
  tvmaze_episode_id: number | null;
  airdate: string | null;
  airtime: string | null;
  airstamp: string | null;
  episode_name: string | null;
  season: number | null;
  episode: number | null;
  show_name: string;
  channel_name: string | null;
  show_image: string | null;
}

interface TrackedShow {
  tvmaze_id: number;
  show_name: string;
  show_image: string | null;
  channel_name: string | null;
  channel_id: string | null;
  status: string | null;
  last_synced: string | null;
  auto_add_to_watchlist: boolean;
  watchlist_reminder_enabled: boolean;
  watchlist_reminder_minutes: number;
  watchlist_autoswitch_enabled: boolean;
  watchlist_autoswitch_seconds: number;
}

interface TVMazeShow {
  id: number;
  name: string;
  status?: string;
  image?: { medium?: string };
  network?: { name?: string };
  summary?: string;
}

interface TVMazeSearchResult {
  score: number;
  show: TVMazeShow;
}

type TVCalendarTab = 'search' | 'calendar' | 'upcoming' | 'myshows' | 'settings';

// Types for upcoming shows
interface UpcomingEpisode {
  id: number;
  name?: string;
  season?: number;
  number?: number;
  airdate?: string;
  airtime?: string;
  airstamp?: string;
  runtime?: number;
  summary?: string;
  image?: {
    medium?: string;
    original?: string;
  };
  // /schedule endpoint has show directly
  show?: {
    id: number;
    name: string;
    type?: string;
    language?: string;
    genres?: string[];
    status?: string;
    image?: {
      medium?: string;
      original?: string;
    };
    network?: {
      name?: string;
    };
    webChannel?: {
      name?: string;
    };
  };
  // /schedule/web endpoint has it in _embedded
  _embedded?: {
    show: {
      id: number;
      name: string;
      type?: string;
      language?: string;
      genres?: string[];
      status?: string;
      image?: {
        medium?: string;
        original?: string;
      };
      network?: {
        name?: string;
      };
      webChannel?: {
        name?: string;
      };
    };
  };
}

interface Props {
  onClose: () => void;
  onPlayChannel?: (channelName: string) => void;
}

// Tab Icons
const SearchIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <circle cx="11" cy="11" r="8" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
  </svg>
);

const CalendarIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
    <line x1="16" y1="2" x2="16" y2="6" />
    <line x1="8" y1="2" x2="8" y2="6" />
    <line x1="3" y1="10" x2="21" y2="10" />
  </svg>
);

const ShowsIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <rect x="2" y="2" width="20" height="20" rx="2.18" />
    <line x1="7" y1="2" x2="7" y2="22" />
    <line x1="17" y1="2" x2="17" y2="22" />
    <line x1="2" y1="12" x2="22" y2="12" />
  </svg>
);

const UpcomingIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <circle cx="12" cy="12" r="10" />
    <polyline points="12 6 12 12 16 14" />
  </svg>
);

const SettingsIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

export function TVCalendarPage({ onClose, onPlayChannel }: Props) {
  const { t } = useTranslation('tvShows');
  const epgClockFormat = useEpgClockFormat();
  const [activeTab, setActiveTab] = useState<TVCalendarTab>('calendar');

  // Calendar state
  const [now, setNow] = useState(() => new Date());
  const [episodes, setEpisodes] = useState<CalendarEpisode[]>([]);
  const [calendarLoading, setCalendarLoading] = useState(true);
  const [calendarRevision, setCalendarRevision] = useState(0);
  const [calendarFailed, setCalendarFailed] = useState(false);
  const [showsRevision, setShowsRevision] = useState(0);
  const [showsFailed, setShowsFailed] = useState(false);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  // My Shows state
  const [shows, setShows] = useState<TrackedShow[]>([]);
  const [showsLoadedFor, setShowsLoadedFor] = useState<TVCalendarTab | null>(null);
  const showsLoading = showsLoadedFor !== activeTab;
  const [showSearchQuery, setShowSearchQuery] = useState('');
  const [removingId, setRemovingId] = useState<number | null>(null);

  // Search tab state
  const [tvmazeQuery, setTvmazeQuery] = useState('');
  const [tvmazeResults, setTvmazeResults] = useState<TVMazeSearchResult[]>([]);
  const [searchState, setSearchState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const searchRequest = useRef(0);
  const tvmazeLoading = searchState === 'loading';
  const [addingShowId, setAddingShowId] = useState<number | null>(null);

  // Selected show details
  const [selectedShow, setSelectedShow] = useState<TrackedShow | null>(null);

  // Delete confirmation modal state
  const [deleteModalShow, setDeleteModalShow] = useState<TrackedShow | null>(null);

  // Episode details modal state
  const [selectedEpisode, setSelectedEpisode] = useState<CalendarEpisode | null>(null);
  const [episodeDetails, setEpisodeDetails] = useState<any | null>(null);
  const [episodeDetailsLoading, setEpisodeDetailsLoading] = useState(false);

  // Sync success modal state
  const [syncModalMessage, setSyncModalMessage] = useState<string | null>(null);

  // Upcoming episodes for tracked shows
  const [showEpisodes, setShowEpisodes] = useState<Record<number, UpcomingEpisode[]>>({});
  const [loadingEpisodes, setLoadingEpisodes] = useState<Set<number>>(new Set());

  // Use global cache and rate limiting (defined outside component)
  const episodeCache = useRef(globalEpisodeCache);

  const processApiQueue = async () => {
    if (processingQueue) return;
    processingQueue = true;

    while (apiCallQueue.length > 0) {
      // Clean up old call times (older than 10 seconds)
      const now = Date.now();
      for (let i = apiCallTimes.length - 1; i >= 0; i--) {
        if (now - apiCallTimes[i] >= 10000) {
          apiCallTimes.splice(i, 1);
        }
      }

      // Check if we can make a call (under 20 calls in last 10 seconds)
      if (apiCallTimes.length >= 20) {
        // Wait until we can make a call
        const oldestCall = apiCallTimes[0];
        const waitTime = 10000 - (now - oldestCall) + 50; // 50ms buffer
        await new Promise(resolve => setTimeout(resolve, waitTime));
        continue;
      }

      // Make the call
      const call = apiCallQueue.shift();
      if (call) {
        apiCallTimes.push(Date.now());
        await call();
      }
    }

    processingQueue = false;
  };

  const queueApiCall = (call: () => Promise<void>) => {
    apiCallQueue.push(call);
    processApiQueue();
  };

  // Check if cache is stale
  const isCacheStale = (cache: EpisodeCache): boolean => {
    const now = new Date();
    const lastFetched = new Date(cache.lastFetched);

    // Stale if 24 hours have passed
    const hoursSinceFetch = (now.getTime() - lastFetched.getTime()) / (1000 * 60 * 60);
    if (hoursSinceFetch >= 24) return true;

    // Stale if current date is past the next episode air date
    if (cache.nextAirDate) {
      const nextAir = new Date(cache.nextAirDate);
      // Add 1 day to next air date to consider it "past"
      nextAir.setDate(nextAir.getDate() + 1);
      if (now > nextAir) return true;
    }

    return false;
  };

  // Upcoming shows state
  const [upcomingEpisodes, setUpcomingEpisodes] = useState<UpcomingEpisode[]>([]);
  const [upcomingLoading, setUpcomingLoading] = useState(true);
  const [upcomingError, setUpcomingError] = useState<string | null>(null);
  const [upcomingRevision, setUpcomingRevision] = useState(0);
  const [upcomingDate, setUpcomingDate] = useState<string>(() => {
    return calendarKey(new Date());
  });

  const monthKey = useMemo(() => {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }, [now]);

  // Load calendar episodes
  useEffect(() => {
    if (activeTab !== 'calendar') return;
    let active = true;
    setCalendarLoading(true);
    setCalendarFailed(false);
    invoke<CalendarEpisode[]>('get_calendar_episodes', { month: monthKey })
      .then(rows => { if (active) setEpisodes(rows ?? []); })
      .catch(error => {
        if (active) {
          setEpisodes([]);
          setCalendarFailed(true);
        }
        console.error(error);
      })
      .finally(() => { if (active) setCalendarLoading(false); });
    return () => { active = false; };
  }, [monthKey, activeTab, calendarRevision]);

  // The tracking buttons also need the latest list when opened before My Shows.
  useEffect(() => {
    setShowsLoadedFor(null);
    setShowsFailed(false);
    if (activeTab !== 'myshows' && activeTab !== 'search' && activeTab !== 'upcoming') return;
    let active = true;
    invoke<TrackedShow[]>('get_tracked_shows')
      .then(rows => { if (active) setShows(rows ?? []); })
      .catch(error => {
        if (active) setShowsFailed(true);
        console.error('[TVCalendarPage] Failed to load shows:', error);
      })
      .finally(() => { if (active) setShowsLoadedFor(activeTab); });
    return () => { active = false; };
  }, [activeTab, showsRevision]);

  const trackedIds = useMemo(() => new Set(shows.map(show => show.tvmaze_id)), [shows]);

  // Load episodes for tracked shows
  useEffect(() => {
    if (activeTab !== 'myshows' || showsLoading || showsFailed || shows.length === 0) return;
    loadEpisodesForShows();
  }, [activeTab, shows, showsLoading, showsFailed]);

  // Load upcoming shows
  useEffect(() => {
    if (activeTab !== 'upcoming') return;
    const request = new AbortController();
    loadUpcomingShows(request.signal);
    return () => request.abort();
  }, [activeTab, upcomingDate, upcomingRevision]);

  // Navigation helpers for date
  const goToPreviousDay = () => {
    setUpcomingDate(date => calendarKey(calendarDay(date, -1)));
  };

  const goToNextDay = () => {
    setUpcomingDate(date => calendarKey(calendarDay(date, 1)));
  };

  const goToToday = () => {
    setUpcomingDate(calendarKey(new Date()));
  };

  // Show types to filter out from Upcoming Shows
  const EXCLUDED_TYPES = ['Talk Show', 'News', 'Game Show', 'Sports', 'Variety'];

  async function loadUpcomingShows(signal: AbortSignal) {
    setUpcomingLoading(true);
    setUpcomingError(null);
    try {
      const response = await fetch(
        `https://api.tvmaze.com/schedule?country=US&date=${upcomingDate}`,
        { signal }
      );
      if (!response.ok) throw new Error(`Failed to fetch schedule for ${upcomingDate}`);

      const episodes: UpcomingEpisode[] = await response.json();

      // Filter out news, talk shows, and other bloat; keep only English shows
      const filteredEpisodes = episodes.filter(ep => {
        const show = ep.show || ep._embedded?.show;
        if (!show) return false;

        // Filter out excluded show types
        if (show.type && EXCLUDED_TYPES.includes(show.type)) return false;

        // Filter for English language only
        if (show.language && show.language !== 'English') return false;

        return true;
      });

      if (!signal.aborted) setUpcomingEpisodes(filteredEpisodes);
    } catch (e: any) {
      if (signal.aborted) return;
      console.error('[TVCalendarPage] Failed to load upcoming shows:', e);
      setUpcomingError(translateNativeError(e.toString()) || e.toString());
    } finally {
      if (!signal.aborted) setUpcomingLoading(false);
    }
  }

  async function loadEpisodesForShows() {
    const episodeMap: Record<number, UpcomingEpisode[]> = {};
    const loadingSet = new Set<number>();

    // Check cache first
    for (const show of shows) {
      const cache = episodeCache.current[show.tvmaze_id];
      if (cache && !isCacheStale(cache)) {
        // Use cached data
        episodeMap[show.tvmaze_id] = upcomingBroadcasts(cache.episodes);
      } else {
        // Need to fetch
        loadingSet.add(show.tvmaze_id);
      }
    }

    // If all shows are cached, just update state and return
    if (loadingSet.size === 0) {
      setShowEpisodes(episodeMap);
      return;
    }

    setLoadingEpisodes(loadingSet);

    // Fetch uncached shows with rate limiting
    const fetchPromises = shows
      .filter(show => loadingSet.has(show.tvmaze_id))
      .map(show => {
        return new Promise<void>((resolve) => {
          queueApiCall(async () => {
            try {
              const result = await invoke<{ episodes: UpcomingEpisode[] }>('get_show_details_with_episodes', {
                tvmazeId: show.tvmaze_id,
              });

              const futureEpisodes = upcomingBroadcasts(result.episodes);

              // Get next air date
              const nextAirDate = futureEpisodes.length > 0 ? futureEpisodes[0].airdate || null : null;

              // Update cache
              episodeCache.current[show.tvmaze_id] = {
                episodes: futureEpisodes,
                nextAirDate,
                lastFetched: Date.now(),
              };

              episodeMap[show.tvmaze_id] = futureEpisodes;
            } catch (e) {
              console.error(`[TVCalendarPage] Failed to load episodes for ${show.show_name}:`, e);
              // Keep cached data if available, otherwise empty
              const cached = episodeCache.current[show.tvmaze_id];
              episodeMap[show.tvmaze_id] = upcomingBroadcasts(cached?.episodes || []);
            }
            resolve();
          });
        });
      });

    await Promise.all(fetchPromises);

    // Wait for queue to finish processing
    while (apiCallQueue.length > 0 || processingQueue) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    // Save cache to localStorage
    saveCacheToStorage(episodeCache.current);

    setShowEpisodes(prev => ({ ...prev, ...episodeMap }));
    setLoadingEpisodes(new Set());
  }

  // Helper function to strip HTML tags
  function stripHtml(html: string): string {
    if (!html) return '';
    return html.replace(/<[^>]*>/g, '');
  }

  useEffect(() => {
    setEpisodeDetails(null);
    setEpisodeDetailsLoading(!!selectedEpisode?.tvmaze_episode_id);
    if (!selectedEpisode?.tvmaze_episode_id) return;
    let active = true;
    invoke('get_episode_details', { tvmazeEpisodeId: selectedEpisode.tvmaze_episode_id })
      .then(details => { if (active) setEpisodeDetails(details); })
      .catch(error => console.error('[TVCalendarPage] Failed to load episode details:', error))
      .finally(() => { if (active) setEpisodeDetailsLoading(false); });
    return () => { active = false; };
  }, [selectedEpisode]);

  // TVMaze search
  async function searchTVMaze() {
    if (!tvmazeQuery.trim() || tvmazeLoading) return;
    const request = ++searchRequest.current;
    setSearchState('loading');
    try {
      const results = await invoke<TVMazeSearchResult[]>('search_tvmaze', { query: tvmazeQuery.trim() });
      if (request !== searchRequest.current) return;
      setTvmazeResults(results ?? []);
      setSearchState('done');
    } catch (e) {
      if (request !== searchRequest.current) return;
      console.error('[TVCalendarPage] TVMaze search failed:', e);
      setSearchState('error');
    }
  }

  async function addShow(show: TVMazeShow, networkName?: string) {
    setAddingShowId(show.id);
    try {
      await invoke('add_tv_favorite', {
        tvmazeId: show.id,
        showName: show.name,
        showImage: show.image?.medium ?? null,
        channelName: networkName ?? show.network?.name ?? null,
        channelId: null,
        status: show.status ?? null,
      });
      setShowSearchQuery('');
      setActiveTab('myshows');
    } catch (e: any) {
      alert(t('failedToAdd', { error: String(e) }));
    } finally {
      setAddingShowId(null);
    }
  }

  function confirmRemoveShow(show: TrackedShow) {
    setDeleteModalShow(show);
  }

  async function executeRemoveShow() {
    if (!deleteModalShow) return;
    const { tvmaze_id, show_name } = deleteModalShow;
    setRemovingId(tvmaze_id);
    try {
      await invoke('remove_tv_favorite', { tvmazeId: tvmaze_id });
      setShows(prev => prev.filter(s => s.tvmaze_id !== tvmaze_id));
      setDeleteModalShow(null);
    } catch (e: any) {
      alert(t('failedToRemove', { error: String(e) }));
    } finally {
      setRemovingId(null);
    }
  }

  async function manualSync() {
    setSyncing(true);
    try {
      const result = await invoke<{
        synced_count: number;
        watchlist_added_count: number;
        episodes_to_add: AutoAddEpisode[];
      }>('sync_tvmaze_shows');

      // Add auto-added episodes to watchlist
      if (result.episodes_to_add && result.episodes_to_add.length > 0) {
        // Group episodes by show to clear each show's old entries before adding new ones
        const episodesByShow = new Map<number, AutoAddEpisode[]>();
        for (const ep of result.episodes_to_add) {
          const existing = episodesByShow.get(ep.tvmaze_id) || [];
          existing.push(ep);
          episodesByShow.set(ep.tvmaze_id, existing);
        }

        // Batch resolve channels to avoid N+1 lookups
        const allChannelIds = [...new Set([...episodesByShow.values()].flat().filter(ep => ep.channel_id).map(ep => ep.channel_id!))];
        const channelMap = new Map<string, StoredChannel>();
        if (allChannelIds.length > 0) {
          const CHUNK_SIZE = 500;
          for (let i = 0; i < allChannelIds.length; i += CHUNK_SIZE) {
            const chunk = allChannelIds.slice(i, i + CHUNK_SIZE);
            const channels = await db.channels.where('stream_id').anyOf(chunk).toArray();
            for (const ch of channels) channelMap.set(ch.stream_id, ch);
          }
        }
        let addedCount = 0;
        for (const [tvmazeId, episodes] of episodesByShow) {
          // Clear existing auto-added episodes for this show
          await clearAutoAddedEpisodesForShow(tvmazeId);

          // Add new episodes
          for (const ep of episodes) {
            if (ep.channel_id) {
              const channel = channelMap.get(ep.channel_id);
              if (channel) {
                const added = await addTvEpisodeToWatchlist(ep, channel);
                if (added) addedCount++;
              } else {
                console.warn('[TVCalendarPage] Channel not found for auto-add:', ep.channel_id);
              }
            }
          }
        }

        if (addedCount > 0) {
          setSyncModalMessage(t('addedToWatchlist', { count: addedCount }));
        }
      }

      // Refresh calendar
      setCalendarRevision(value => value + 1);
    } catch (e) {
      alert(t('syncFailed', { error: String(e) }));
    } finally {
      setSyncing(false);
    }
  }

  // Calendar helpers
  function changeMonth(delta: number) {
    setNow(prev => calendarMonth(prev, delta));
  }

  const daysInMonth = useMemo(() => {
    const year = now.getFullYear();
    const month = now.getMonth();
    const firstDay = new Date(year, month, 1);
    const days: Date[] = [];
    const startPadding = firstDay.getDay();
    for (let i = startPadding - 1; i >= 0; i--) {
      days.push(new Date(year, month, -i));
    }
    const count = new Date(year, month + 1, 0).getDate();
    for (let d = 1; d <= count; d++) days.push(new Date(year, month, d));
    return days;
  }, [now]);

  const episodesByDay = useMemo(() => {
    const map: Record<string, CalendarEpisode[]> = {};
    for (const ep of episodes) {
      if (!ep.airdate) continue;
      const key = ep.airdate.slice(0, 10);
      if (!map[key]) map[key] = [];
      map[key].push(ep);
    }
    for (const k of Object.keys(map)) {
      map[k].sort((a, b) => (a.airtime ?? '').localeCompare(b.airtime ?? ''));
    }
    return map;
  }, [episodes]);

  // Filtered shows for My Shows tab
  const filteredShows = useMemo(() => {
    if (!showSearchQuery.trim()) return shows;
    return shows.filter(s =>
      matchesSearch(s.show_name, showSearchQuery) ||
      matchesSearch(s.channel_name, showSearchQuery)
    );
  }, [shows, showSearchQuery]);

  // Status helpers
  const getStatusColor = (status: string | null) => {
    switch (status?.toLowerCase()) {
      case 'running': return '#4ade80';
      case 'ended': return '#f87171';
      case 'to be determined': return '#fbbf24';
      case 'in development': return '#60a5fa';
      default: return '#9ca3af';
    }
  };

  // Render Search Tab
  const renderSearchTab = () => (
    <div className="tvcp-search-tab">
      <div className="tvcp-search-header">
        <h2>{t('searchTVShows')}</h2>
        <p>{t('findAndTrack')}</p>
      </div>

      <div className="tvcp-search-box">
        <input
          type="search"
          aria-label={t('searchShows')}
          placeholder={t('searchPlaceholder')}
          value={tvmazeQuery}
          onChange={e => {
            searchRequest.current++;
            setTvmazeQuery(e.target.value);
            setTvmazeResults([]);
            setSearchState('idle');
          }}
          onKeyDown={e => e.key === 'Enter' && !e.nativeEvent.isComposing && searchTVMaze()}
        />
        <button onClick={searchTVMaze} disabled={tvmazeLoading || !tvmazeQuery.trim()}>
          {tvmazeLoading ? (
            <div className="tvcp-spinner-small" />
          ) : (
            <SearchIcon />
          )}
          {t('search')}
        </button>
      </div>

      {searchState === 'done' && tvmazeResults.length > 0 && (
        <div className="tvcp-search-results">
          <h3>{t('searchResults')}</h3>
          <div className="tvcp-results-grid">
            {tvmazeResults.map(result => (
              <div key={result.show.id} className="tvcp-result-card">
                <div className="tvcp-result-poster">
                  {result.show.image?.medium ? (
                    <img src={result.show.image.medium} alt={result.show.name} />
                  ) : (
                    <div className="tvcp-result-placeholder">
                      <ShowsIcon />
                    </div>
                  )}
                </div>
                <div className="tvcp-result-info">
                  <h4>{result.show.name}</h4>
                  <span className="tvcp-result-network">{result.show.network?.name || t('unknownNetwork')}</span>
                  {result.show.status && (
                    <span
                      className="tvcp-result-status"
                      style={{ backgroundColor: getStatusColor(result.show.status) }}
                    >
                      {result.show.status}
                    </span>
                  )}
                  {result.show.summary && (
                    <p className="tvcp-result-summary">
                      {result.show.summary.replace(/<[^>]*>/g, '').slice(0, 150)}...
                    </p>
                  )}
                  <button
                    className="tvcp-add-show-btn"
                    onClick={() => addShow(result.show)}
                    disabled={showsLoading || showsFailed || addingShowId != null || trackedIds.has(result.show.id)}
                  >
                    {trackedIds.has(result.show.id) ? t('tracked') : addingShowId === result.show.id ? (
                      <>
                        <div className="tvcp-spinner-small" />
                        {t('adding')}
                      </>
                    ) : (
                      <>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <line x1="12" y1="5" x2="12" y2="19" />
                          <line x1="5" y1="12" x2="19" y2="12" />
                        </svg>
                        {t('trackShow')}
                      </>
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {searchState === 'error' && (
        <div className="tvcp-upcoming-error" role="alert">
          <p>{t('searchFailed')}</p>
          <button onClick={searchTVMaze}>{i18n.t('common:retry')}</button>
        </div>
      )}
      {tvmazeResults.length === 0 && searchState === 'done' && (
        <div className="tvcp-search-empty" role="status">
          <ShowsIcon />
          <p>{t('noShowsTryDifferent')}</p>
        </div>
      )}
    </div>
  );

  const episodeTime = (ep: CalendarEpisode) => ep.airstamp
    ? formatTime(new Date(ep.airstamp), { hour: '2-digit', minute: '2-digit', hour12: epgClockFormat !== '24h' })
    : ep.airtime ?? t('tba');

  const dayLabel = selectedDay ? formatDate(calendarDay(selectedDay), {
    weekday: 'long', month: 'long', day: 'numeric',
  }) : '';

  // Render Calendar Tab
  const renderCalendarTab = () => {
    const monthLabel = formatDate(now, { month: 'long', year: 'numeric' });

    return (
      <div className="tvcp-calendar-tab">
        <div className="tvcp-calendar-header">
          <h2>{t('title')}</h2>
          <div className="tvcp-calendar-controls">
            <button onClick={() => changeMonth(-1)}>← {t('prev')}</button>
            <span className="tvcp-month-label" aria-live="polite">{monthLabel}</span>
            <button onClick={() => changeMonth(1)}>{t('next')} →</button>
            <button onClick={manualSync} disabled={syncing} className="tvcp-sync-btn">
              {syncing ? t('syncing') : `↻ ${t('sync')}`}
            </button>
          </div>
        </div>

        <div className="tvcp-calendar-grid-container">
          <div className="tvcp-weekdays">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => (
              <div key={d} className="tvcp-weekday">{t(WEEKDAY_KEYS[d])}</div>
            ))}
          </div>

          {calendarLoading ? (
            <div className="tvcp-calendar-loading">
              <div className="tvcp-spinner" />
              <span>{t('loadingEpisodes')}</span>
            </div>
          ) : calendarFailed ? (
            <div className="tvcp-upcoming-error" role="alert">
              <p>{t('title')} · {i18n.t('common:unknownErrorOccurred')}</p>
              <button onClick={() => setCalendarRevision(value => value + 1)}>{i18n.t('common:retry')}</button>
            </div>
          ) : (
            <div className="tvcp-calendar-grid">
              {daysInMonth.map(date => {
                const dateKey = calendarKey(date);
                const dayEps = episodesByDay[dateKey] ?? [];
                const isCurrentMonth = date.getMonth() === now.getMonth();
                const isToday = new Date().toDateString() === date.toDateString();

                return (
                  <div
                    key={dateKey}
                    className={`tvcp-day ${!isCurrentMonth ? 'other-month' : ''} ${isToday ? 'today' : ''}`}
                  >
                    <div className="tvcp-daynum">{date.getDate()}</div>
                    <div className="tvcp-daycontent">
                      {dayEps.slice(0, 3).map((ep, i) => (
                        <button type="button"
                          key={i}
                          className="tvcp-episode"
                          data-key={ep.tvmaze_episode_id ?? `${ep.airdate ?? ''}|${ep.show_name}|${ep.season ?? ''}|${ep.episode ?? ''}`}
                          onClick={() => setSelectedEpisode(ep)}
                          style={{ cursor: 'pointer' }}
                          title={`${ep.show_name} S${ep.season ?? '?'}E${ep.episode ?? '?'}${ep.channel_name ? ` ${t('onChannel', { channel: ep.channel_name })}` : ''} - ${t('clickForDetails')}`}
                        >
                          <span className="tvcp-ep-time">{episodeTime(ep)}</span>
                          <span className="tvcp-ep-show">{ep.show_name}</span>
                        </button>
                      ))}
                      {dayEps.length > 0 && (
                        <button
                          className={`tvcp-more-episodes${dayEps.length <= 3 ? ' compact-only' : ''}`}
                          aria-label={`${formatDate(date, { month: 'long', day: 'numeric' })}, ${t('episodesCount', { count: dayEps.length })}`}
                          onClick={() => setSelectedDay(dateKey)}
                        >
                          <span>{dayEps.length > 3 && t('moreCount', { count: dayEps.length - 3 })}</span>
                          <span>{dayEps.length}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  };

  // Render Upcoming Shows Tab
  const renderUpcomingTab = () => {
    const dateObj = calendarDay(upcomingDate);
    const isToday = dateObj.toDateString() === new Date().toDateString();
    const episodes = upcomingEpisodes;

    return (
      <div className="tvcp-upcoming-tab">
        <div className="tvcp-upcoming-header">
          <h2>{t('upcomingShows')}</h2>
          <p>{t('scheduleForWebChannels')}</p>
        </div>

        {/* Date Picker */}
        <div className="tvcp-upcoming-date-picker">
          <button
            className="tvcp-date-nav-btn"
            onClick={goToPreviousDay}
            title={t('prevDay')}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <div className="tvcp-date-picker-center">
            <input
              type="date"
              aria-label={t('upcomingShows')}
              value={upcomingDate}
              onChange={(e) => { if (e.target.value) setUpcomingDate(e.target.value); }}
              className="tvcp-date-input"
            />
            {!isToday && (
              <button className="tvcp-today-btn" onClick={goToToday}>
                {t('today')}
              </button>
            )}
          </div>
          <button
            className="tvcp-date-nav-btn"
            onClick={goToNextDay}
            title={t('nextDay')}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </div>

        <div className="tvcp-upcoming-date-display">
          <div className={`tvcp-date-badge ${isToday ? 'today' : ''}`}>
            <span className="tvcp-date-day">
              {formatDate(dateObj, { weekday: 'short' })}
            </span>
            <span className="tvcp-date-num">{dateObj.getDate()}</span>
          </div>
          <span className="tvcp-date-full">
            {formatDate(dateObj, { weekday: 'long', month: 'long', day: 'numeric' })}
          </span>
          {!upcomingLoading && !upcomingError && (
            <span className="tvcp-date-count">{t('episodesCount', { count: episodes.length })}</span>
          )}
        </div>

        {upcomingLoading ? (
          <div className="tvcp-upcoming-loading">
            <div className="tvcp-spinner" />
            <span>{t('loadingUpcoming')}</span>
          </div>
        ) : upcomingError ? (
          <div className="tvcp-upcoming-error">
            <p>{t('failedLoadUpcoming')}</p>
            <span>{upcomingError}</span>
            <button onClick={() => setUpcomingRevision(value => value + 1)}>{i18n.t('common:retry')}</button>
          </div>
        ) : episodes.length === 0 ? (
          <div className="tvcp-upcoming-empty">
            <UpcomingIcon />
            <p>{t('noEpisodesForDate')}</p>
          </div>
        ) : (
          <div className="tvcp-upcoming-content">
            <div className="tvcp-upcoming-day">
              <div className="tvcp-upcoming-episodes">
                {episodes.map(episode => {
                      const show = episode.show || episode._embedded?.show;
                      const showImage = show?.image?.medium || episode.image?.medium;
                      const isAdding = addingShowId === show?.id;

                      // Check if show is already tracked
                      const isTracked = show && trackedIds.has(show.id);

                      return (
                        <div key={episode.id} className="tvcp-upcoming-card" data-key={episode.id}>
                          <div
                            className="tvcp-upcoming-card-content"
                            onClick={() => show && setSelectedShow({
                              tvmaze_id: show.id,
                              show_name: show.name,
                              show_image: show.image?.medium ?? null,
                              channel_name: show.network?.name || show.webChannel?.name || null,
                              channel_id: null,
                              status: show.status ?? null,
                              last_synced: null,
                              auto_add_to_watchlist: false,
                              watchlist_reminder_enabled: true,
                              watchlist_reminder_minutes: 5,
                              watchlist_autoswitch_enabled: false,
                              watchlist_autoswitch_seconds: 30,
                            })}
                            style={{ cursor: show ? 'pointer' : 'default' }}
                          >
                            <div className="tvcp-upcoming-image">
                              {showImage ? (
                                <img src={showImage} alt={show?.name || 'Show'} />
                              ) : (
                                <div className="tvcp-upcoming-placeholder">
                                  <ShowsIcon />
                                </div>
                              )}
                            </div>
                            <div className="tvcp-upcoming-info">
                              <h4>{show?.name || t('unknownShow')}</h4>
                              <div className="tvcp-upcoming-episode-title">
                                {episode.name || t('episodeNumber', { number: episode.number })}
                                {episode.season && episode.number && (
                                  <span className="tvcp-se-num">S{episode.season}E{episode.number}</span>
                                )}
                              </div>
                              <div className="tvcp-upcoming-meta">
                                {/* Use airstamp for accurate local timezone conversion */}
                                {(episode.airstamp || episode.airtime) && (
                                  <span>
                                    {episode.airstamp
                                      ? formatTime(new Date(episode.airstamp), { hour: '2-digit', minute: '2-digit', hour12: epgClockFormat !== '24h' })
                                      : episode.airtime}
                                  </span>
                                )}
                                {episode.runtime && (
                                  <>
                                    <span className="tvcp-dot">•</span>
                                    <span>{episode.runtime} min</span>
                                  </>
                                )}
                                {show?.genres && show.genres.length > 0 && (
                                  <>
                                    <span className="tvcp-dot">•</span>
                                    <span className="tvcp-genre-tag">{show.genres[0]}</span>
                                  </>
                                )}
                              </div>
                              {(show?.network?.name || show?.webChannel?.name) && (
                                <div className="tvcp-upcoming-network">
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <polygon points="5 3 19 12 5 21 5 3" />
                                  </svg>
                                  <span>{show.network?.name || show.webChannel?.name}</span>
                                </div>
                              )}
                              {episode.summary && (
                                <p className="tvcp-upcoming-summary">{stripHtml(episode.summary)}</p>
                              )}
                            </div>
                          </div>
                          {show && !isTracked && (
                            <button
                              className="tvcp-upcoming-add-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                addShow(show, show.network?.name || show.webChannel?.name);
                              }}
                              disabled={showsLoading || showsFailed || addingShowId != null}
                              title={t('addToMyShows')}
                            >
                              {isAdding ? (
                                <div className="tvcp-spinner-small" />
                              ) : (
                                <>
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <line x1="12" y1="5" x2="12" y2="19" />
                                    <line x1="5" y1="12" x2="19" y2="12" />
                                  </svg>
                                  {t('myShows')}
                                </>
                              )}
                            </button>
                          )}
                          {show && isTracked && (
                            <span className="tvcp-upcoming-tracked-badge">
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <polyline points="20 6 9 17 4 12" />
                              </svg>
                              {t('tracked')}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
          )}
        </div>
      );
    };

  // Render My Shows Tab
  const renderMyShowsTab = () => (
    <div className="tvcp-myshows-tab">
      <div className="tvcp-myshows-header">
        <h2>{t('myShows')}</h2>
        {shows.length > 0 && <div className="tvcp-myshows-search">
          <input
            type="search"
            aria-label={t('searchYourShowsPlaceholder')}
            placeholder={t('searchYourShowsPlaceholder')}
            value={showSearchQuery}
            onChange={e => setShowSearchQuery(e.target.value)}
          />
        </div>}
      </div>

      {showsLoading ? (
        <div className="tvcp-myshows-loading">
          <div className="tvcp-spinner" />
          <span>{t('loadingShows')}</span>
        </div>
      ) : filteredShows.length === 0 ? (
        <div className="tvcp-myshows-empty">
          <ShowsIcon />
          <h3>{shows.length ? t('noShowsMatch') : t('noShowsTracked')}</h3>
          <p>{shows.length ? t('tryDifferentTerm') : t('findAndTrack')}</p>
          {shows.length ? (
            <button className="tvcp-add-show-btn" onClick={() => setShowSearchQuery('')}>{i18n.t('common:clearSearch')}</button>
          ) : (
            <button className="tvcp-add-show-btn" onClick={() => setActiveTab('search')}>{t('searchShows')}</button>
          )}
        </div>
      ) : (
        <div className="tvcp-myshows-grid">
          {filteredShows.map(show => (
            <div
              key={show.tvmaze_id}
              className="tvcp-myshow-card"
            >
              <div className="tvcp-myshow-poster">
                {show.show_image ? (
                  <img loading="lazy" src={show.show_image} alt="" />
                ) : (
                  <div className="tvcp-myshow-placeholder">
                    <ShowsIcon />
                  </div>
                )}
                <span
                  className="tvcp-myshow-status"
                  style={{ backgroundColor: getStatusColor(show.status) }}
                >
                  {show.status || t('unknown')}
                </span>
              </div>
              <div className="tvcp-myshow-info">
                <h4>
                  <button type="button" className="tvcp-show-details" onClick={() => setSelectedShow(show)} title={show.show_name}>
                    {show.show_name}
                  </button>
                </h4>
                {(() => {
                  const nextEp = showEpisodes[show.tvmaze_id]?.[0];
                  const isLoading = loadingEpisodes.has(show.tvmaze_id);
                  return (
                    <>
                      {show.channel_name && (
                        <div className="tvcp-myshow-channel">
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <polygon points="5 3 19 12 5 21 5 3" />
                          </svg>
                          {show.channel_name}
                        </div>
                      )}
                      {isLoading ? (
                        <div className="tvcp-myshow-upcoming tvcp-myshow-upcoming--loading">
                          <div className="tvcp-spinner-tiny" />
                          <span>{t('loadingEpisodes')}</span>
                        </div>
                      ) : nextEp ? (
                        <div className="tvcp-myshow-upcoming">
                          <div className="tvcp-myshow-upcoming-label">{t('nextEpisode')}</div>
                          <div className="tvcp-myshow-upcoming-title">
                            {nextEp.name}
                            {nextEp.season && nextEp.number && (
                              <span className="tvcp-myshow-se-num">S{nextEp.season}E{nextEp.number}</span>
                            )}
                          </div>
                          {nextEp.airdate && (
                            <div className="tvcp-myshow-upcoming-date">
                              {formatDate(new Date(episodeStart(nextEp)), {
                                month: 'short',
                                day: 'numeric',
                                weekday: 'short'
                              })}
                              {/* Use airstamp for accurate local timezone conversion */}
                              {nextEp.airstamp ? (
                                <span className="tvcp-myshow-upcoming-time">
                                  {' '}{t('at')} {formatTime(new Date(nextEp.airstamp), {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    hour12: epgClockFormat !== '24h'
                                  })}
                                </span>
                              ) : nextEp.airtime ? (
                                <span className="tvcp-myshow-upcoming-time"> {t('at')} {nextEp.airtime}</span>
                              ) : null}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="tvcp-myshow-upcoming tvcp-myshow-upcoming--none">
                          <span>{t('noUpcomingEpisodes')}</span>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
              <div className="tvcp-myshow-actions">
                <button
                  className="tvcp-action-btn tvcp-remove-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    confirmRemoveShow(show);
                  }}
                  disabled={removingId === show.tvmaze_id}
                  title={t('removeShow')}
                  aria-label={t('removeShow') + ' · ' + show.show_name}
                >
                  {removingId === show.tvmaze_id ? (
                    <div className="tvcp-spinner-small" />
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                    </svg>
                  )}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const renderContent = () => {
    switch (activeTab) {
      case 'search':
        return renderSearchTab();
      case 'calendar':
        return renderCalendarTab();
      case 'upcoming':
        return renderUpcomingTab();
      case 'myshows':
        return renderMyShowsTab();
      case 'settings':
        return <TVCalendarTab />;
    }
  };

  return (
    <div className="tvcp-page">
      {/* Top Navigation */}
      <header className="tvcp-topbar page-tabs">
        <div className="tvcp-topbar-left page-tabs-left">
          <div className="tvcp-brand">
            <svg className="tvcp-brand-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
              <line x1="16" y1="2" x2="16" y2="6" />
              <line x1="8" y1="2" x2="8" y2="6" />
              <line x1="3" y1="10" x2="21" y2="10" />
            </svg>
            <span className="tvcp-brand-name">{t('title')}</span>
          </div>
        </div>

        <div className="tvcp-topbar-center page-tabs-center">
          <button
            className={`tvcp-topbar-item ${activeTab === 'search' ? 'active' : ''}`}
            aria-pressed={activeTab === 'search'}
            title={t('searchShows')}
            data-key="search"
            onClick={() => setActiveTab('search')}
          >
            <span className="tvcp-topbar-icon"><SearchIcon /></span>
            <span>{t('searchShows')}</span>
          </button>
          <button
            className={`tvcp-topbar-item ${activeTab === 'calendar' ? 'active' : ''}`}
            aria-pressed={activeTab === 'calendar'}
            title={t('calendar')}
            data-key="calendar"
            onClick={() => setActiveTab('calendar')}
          >
            <span className="tvcp-topbar-icon"><CalendarIcon /></span>
            <span>{t('calendar')}</span>
          </button>
          <button
            className={`tvcp-topbar-item ${activeTab === 'upcoming' ? 'active' : ''}`}
            aria-pressed={activeTab === 'upcoming'}
            title={t('upcomingShows')}
            data-key="upcoming"
            onClick={() => setActiveTab('upcoming')}
          >
            <span className="tvcp-topbar-icon"><UpcomingIcon /></span>
            <span>{t('upcomingShows')}</span>
          </button>
          <button
            className={`tvcp-topbar-item ${activeTab === 'myshows' ? 'active' : ''}`}
            aria-pressed={activeTab === 'myshows'}
            title={t('myShows')}
            data-key="myshows"
            onClick={() => setActiveTab('myshows')}
          >
            <span className="tvcp-topbar-icon"><ShowsIcon /></span>
            <span>{t('myShows')}</span>
            {shows.length > 0 && <span className="tvcp-topbar-badge">{shows.length}</span>}
          </button>
          <button
            className={`tvcp-topbar-item ${activeTab === 'settings' ? 'active' : ''}`}
            aria-pressed={activeTab === 'settings'}
            title={t('settings')}
            data-key="settings"
            onClick={() => setActiveTab('settings')}
          >
            <span className="tvcp-topbar-icon"><SettingsIcon /></span>
            <span>{t('settings')}</span>
          </button>
        </div>

        <div className="tvcp-topbar-right page-tabs-right" />
      </header>

      <main className="tvcp-main" key={activeTab}>
        {showsFailed && ['myshows', 'search', 'upcoming'].includes(activeTab) && (
          <div className="tvcp-upcoming-error" role="alert">
            <p>{t('myShows')} · {i18n.t('common:unknownErrorOccurred')}</p>
            <button onClick={() => setShowsRevision(value => value + 1)}>{i18n.t('common:retry')}</button>
          </div>
        )}
        {!(activeTab === 'myshows' && showsFailed) && renderContent()}
      </main>

      {/* Show Details Modal */}
      {selectedShow && (
        <ShowDetailsModal
          isOpen={true}
          tvmazeId={selectedShow.tvmaze_id}
          showName={selectedShow.show_name}
          channelName={selectedShow.channel_name}
          onClose={() => setSelectedShow(null)}
          onPlayChannel={onPlayChannel}
          onChannelSet={(newChannelName) => {
            // Update the selected show
            setSelectedShow({ ...selectedShow, channel_name: newChannelName });
            // Update the shows list so the grid reflects the change
            setShows(prev => prev.map(s =>
              s.tvmaze_id === selectedShow.tvmaze_id
                ? { ...s, channel_name: newChannelName }
                : s
            ));
          }}
        />
      )}

      {/* Delete Confirmation Modal */}
      {deleteModalShow && (
        <div className="tvcp-delete-modal-overlay" onClick={e => { if (e.target === e.currentTarget && !removingId) setDeleteModalShow(null); }}>
          <DialogSurface className="tvcp-delete-modal" label={t('removeShowTitle')} onDismiss={() => { if (!removingId) setDeleteModalShow(null); }}>
            <div className="tvcp-delete-modal-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
            </div>
            <h3>{t('removeShowTitle')}</h3>
            <p>{t('removeConfirm', { name: deleteModalShow.show_name })}</p>
            <div className="tvcp-delete-modal-actions">
              <button
                className="tvcp-delete-modal-cancel"
                onClick={() => setDeleteModalShow(null)}
                disabled={removingId === deleteModalShow.tvmaze_id}
              >
                {i18n.t('common:cancel')}
              </button>
              <button
                className="tvcp-delete-modal-confirm"
                onClick={executeRemoveShow}
                disabled={removingId === deleteModalShow.tvmaze_id}
              >
                {removingId === deleteModalShow.tvmaze_id ? (
                  <>
                    <div className="tvcp-spinner-small" />
                    {t('removing')}
                  </>
                ) : (
                  i18n.t('common:remove')
                )}
              </button>
            </div>
          </DialogSurface>
        </div>
      )}

      {selectedDay && (
        <div className="tvcp-episode-modal-overlay" onClick={e => { if (e.target === e.currentTarget) setSelectedDay(null); }}>
          <DialogSurface className="tvcp-episode-modal tvcp-day-list" label={dayLabel} onDismiss={() => setSelectedDay(null)}>
            <h2>{dayLabel}</h2>
            <button type="button" className="tvcp-episode-modal-close" aria-label={i18n.t('common:close')} onClick={() => setSelectedDay(null)}>×</button>
            <div className="tvcp-episode-modal-content">
              {episodesByDay[selectedDay]?.map((ep, i) => (
                <button type="button" key={i} className="tvcp-episode" onClick={() => setSelectedEpisode(ep)}>
                  <span className="tvcp-ep-time">{episodeTime(ep)}</span>
                  <span>{ep.show_name}{ep.episode_name && ` · ${ep.episode_name}`}</span>
                </button>
              ))}
            </div>
          </DialogSurface>
        </div>
      )}

      {/* Episode Details Modal */}
      {selectedEpisode && (
        <div className="tvcp-episode-modal-overlay" onClick={e => { if (e.target === e.currentTarget) setSelectedEpisode(null); }}>
          <DialogSurface className="tvcp-episode-modal" label={selectedEpisode.show_name} onDismiss={() => setSelectedEpisode(null)}>
            <button className="tvcp-episode-modal-close" aria-label={i18n.t('common:close')} onClick={() => setSelectedEpisode(null)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>

            {episodeDetailsLoading ? (
              <div className="tvcp-episode-modal-loading">
                <div className="tvcp-spinner" />
                <span>{t('loadingEpisodeDetails')}</span>
              </div>
            ) : episodeDetails ? (
              <div className="tvcp-episode-modal-content">
                {/* Episode Image */}
                {episodeDetails.image?.original && (
                  <div className="tvcp-episode-modal-image">
                    <img src={episodeDetails.image.original} alt={episodeDetails.name} />
                  </div>
                )}

                <div className="tvcp-episode-modal-info">
                  <h2>{episodeDetails.name}</h2>

                  <div className="tvcp-episode-modal-meta">
                    {episodeDetails.season && episodeDetails.number && (
                      <span className="tvcp-episode-modal-se-num">S{episodeDetails.season}E{episodeDetails.number}</span>
                    )}
                    {episodeDetails.airdate && (
                      <span>{formatDate(calendarDay(episodeDetails.airdate), {
                        weekday: 'long',
                        year: 'numeric',
                        month: 'long',
                        day: 'numeric'
                      })}</span>
                    )}
                    {episodeDetails.airtime && (
                      <span className="tvcp-episode-modal-time">{episodeDetails.airtime}</span>
                    )}
                    {episodeDetails.runtime && (
                      <span>{episodeDetails.runtime} min</span>
                    )}
                  </div>

                  {episodeDetails.summary && (
                    <div className="tvcp-episode-modal-summary">
                      {stripHtml(episodeDetails.summary)}
                    </div>
                  )}

                  {/* Show Name */}
                  {episodeDetails._embedded?.show?.name && (
                    <div className="tvcp-episode-modal-show">
                      <span>{t('from')}</span>
                      <strong>{episodeDetails._embedded.show.name}</strong>
                    </div>
                  )}

                  {/* Play Channel Button */}
                  {selectedEpisode.channel_name && onPlayChannel && (
                    <button
                      className="tvcp-episode-modal-play"
                      onClick={() => {
                        onPlayChannel(selectedEpisode.channel_name!);
                        setSelectedDay(null);
                        setSelectedEpisode(null);
                        setEpisodeDetails(null);
                      }}
                    >
                      <svg viewBox="0 0 24 24" fill="currentColor">
                        <polygon points="5 3 19 12 5 21 5 3" />
                      </svg>
                      {t('watchOnChannel', { channel: selectedEpisode.channel_name })}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="tvcp-episode-modal-content tvcp-episode-modal-info">
                <h2>{selectedEpisode.show_name}</h2>
                <p>{episodeTime(selectedEpisode)} {selectedEpisode.episode_name}</p>
                {selectedEpisode.tvmaze_episode_id && <p>{t('failedLoadEpisodeDetails')}</p>}
              </div>
            )}
          </DialogSurface>
        </div>
      )}

      {/* Sync Success Modal */}
      {syncModalMessage && (
        <div className="tvcp-delete-modal-overlay" onClick={e => { if (e.target === e.currentTarget) setSyncModalMessage(null); }}>
          <DialogSurface className="tvcp-delete-modal" label={t('syncComplete')} onDismiss={() => setSyncModalMessage(null)}>
            <div className="tvcp-delete-modal-icon" style={{ color: '#4ade80' }}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                <polyline points="22 4 12 14.01 9 11.01" />
              </svg>
            </div>
            <h3>{t('syncComplete')}</h3>
            <p>{syncModalMessage}</p>
            <div className="tvcp-delete-modal-actions">
              <button
                className="tvcp-delete-modal-confirm"
                onClick={() => setSyncModalMessage(null)}
                style={{ background: '#4ade80' }}
              >
                {i18n.t('common:ok')}
              </button>
            </div>
          </DialogSurface>
        </div>
      )}
    </div>
  );
}
