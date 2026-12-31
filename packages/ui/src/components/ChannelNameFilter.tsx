import i18n from '../i18n';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { db } from '../db';
import { useSettingsStore } from '../stores/settingsStore';
import './ChannelNameFilter.css';

export function ChannelNameFilter({ view, nativeWords }: { view: string; nativeWords?: string[] }) {
  const { t } = useTranslation('settings');
  const stored = useSettingsStore(s => s.viewFilterWords[view]);
  const save = useSettingsStore(s => s.setViewFilterWords);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const current = nativeWords ?? stored ?? [];
  const submit = async () => {
    if (busy || draft === null) return;
    const words = [...new Set(draft.split(',').map(word => word.trim()).filter(Boolean))];
    setBusy(true);
    try {
      if (nativeWords) await db.categories.update(view, { filter_words: words });
      else save(view, words);
      setFailed(false);
      setDraft(null);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  };
  return (
    <div className="channel-name-filter" onPointerDown={event => event.stopPropagation()}>
      <label>
        <span>{t('channelManager.filterWords')}</span>
        <input type="text" value={draft ?? current.join(', ')} maxLength={1024}
          title={t('channelManager.filterWordsHint')} placeholder="US |, ^PT:, (FHD)$"
          onChange={event => setDraft(event.target.value)} disabled={busy}
          onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); void submit(); }
            if (event.key === 'Escape' && draft !== null) { event.stopPropagation(); setDraft(null); }
          }} />
      </label>
      <button type="button" disabled={busy || draft === null} onClick={submit}>{i18n.t('common:save')}</button>
      {failed && <span role="alert">{t('failover.failedToSave')}</span>}
    </div>
  );
}
