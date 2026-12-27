import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDate } from '../../utils/dateTime';
import i18n from '../../i18n';
import {
  getLeagueNews,
  getAvailableLeagues,
  type NewsArticle,
} from '../../services/sports';
import { useSportsSettingsStore } from '../../stores/sportsSettingsStore';
import './LoadingSkeleton.css';

interface NewsTabProps {
  onSearchChannels?: (channelName: string) => void;
}

export function NewsTab({ }: NewsTabProps) {
  useTranslation();
  const [news, setNews] = useState<NewsArticle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedLeague, setSelectedLeague] = useState<string>('all');
  
  const { newsLeagues, loaded, loadSettings } = useSportsSettingsStore();
  const leagues = getAvailableLeagues();

  useEffect(() => {
    if (!loaded) {
      loadSettings();
    }
  }, [loaded, loadSettings]);

  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!loaded) return;
    let active = true;
    setLoading(true);
    setError(null);
    async function loadNews() {
      if (selectedLeague !== 'all') return getLeagueNews(selectedLeague, 30);
      const allNews: NewsArticle[] = [];
      for (const leagueId of newsLeagues) {
        if (!active) break;
        allNews.push(...await getLeagueNews(leagueId, 10));
      }
      return allNews.sort((a, b) => (b.published?.getTime() ?? 0) - (a.published?.getTime() ?? 0)).slice(0, 50);
    }
    loadNews()
      .then(items => { if (active) setNews(items); })
      .catch(err => {
        if (!active) return;
        console.error('[NewsTab] Failed to load:', err);
        setError(i18n.t('sports:failedLoadNews'));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [selectedLeague, newsLeagues, loaded, revision]);

  return (
    <div className="sports-tab-content">
      <div className="news-header">
        <h2>{i18n.t('sports:news')}</h2>
        <select
          className="news-league-select"
          aria-label={i18n.t('sports:selectLeague')}
          value={selectedLeague}
          onChange={(e) => setSelectedLeague(e.target.value)}
        >
          <option value="all">{i18n.t('sports:allLeagues')}</option>
          {leagues.map(league => (
            <option key={league.id} value={league.id}>{league.name}</option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="skeleton-grid" aria-busy="true">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="skeleton-news-card">
              <div className="skeleton skeleton-image skeleton-shimmer" />
              <div className="skeleton-news-content">
                <div className="skeleton skeleton-text skeleton-text-sm skeleton-shimmer" />
                <div className="skeleton skeleton-text skeleton-text-lg skeleton-shimmer" />
                <div className="skeleton skeleton-text skeleton-shimmer" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="sports-error" role="alert">
          <p>{error}</p>
          <button className="sports-btn" onClick={() => setRevision(value => value + 1)}>{i18n.t('common:retry')}</button>
        </div>
      ) : news.length === 0 ? (
        <div className="sports-empty">
          <h3>{i18n.t('sports:noNewsAvailable')}</h3>
          <p>{i18n.t('sports:noNewsCheckBack')}</p>
        </div>
      ) : (
        <div className="news-grid">
          {news.map((article, idx) => (
            <NewsCard key={`${article.id}-${idx}`} article={article} />
          ))}
        </div>
      )}
    </div>
  );
}

interface NewsCardProps {
  article: NewsArticle;
}

function NewsCard({ article }: NewsCardProps) {
  useTranslation();
  const formatRelativeDate = (date?: Date) => {
    if (!date) return '';
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const days = Math.floor(hours / 24);
    
    if (hours < 1) return i18n.t('time:justNow');
    if (hours < 24) return i18n.t('time:hAgo', { count: hours });
    if (days < 7) return i18n.t('time:dAgo', { count: days });
    return formatDate(date);
  };

  return (
    <a
      href={article.link}
      className="news-card"
      target="_blank"
      rel="noopener noreferrer"
    >
      {article.image && (
        <div className="news-card-image-wrapper">
          <img 
            src={article.image} 
            alt={article.title} 
            className="news-card-image"
            onError={(e) => { 
              e.currentTarget.parentElement!.style.display = 'none'; 
            }}
          />
        </div>
      )}
      <div className="news-card-content">
        <div className="news-card-meta">
          <span className="news-card-league">{article.leagueId.replace('-', ' ').toUpperCase()}</span>
          {article.published && (
            <span className="news-card-date">{formatRelativeDate(article.published)}</span>
          )}
        </div>
        <h3 className="news-card-title">{article.title}</h3>
        {article.description && (
          <p className="news-card-desc">{article.description}</p>
        )}
      </div>
    </a>
  );
}
