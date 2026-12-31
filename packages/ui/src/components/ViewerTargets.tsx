import i18n from '../i18n';
import { secondaryIds } from '../utils/multiview';

export function ViewerTargets({ layout, play }: { layout?: string; play: (slot: number) => void }) {
  const ids = [1, ...secondaryIds(layout)];
  const label = (slot: number) => i18n.t(slot === 1 ? 'player:sendToViewerMain' : 'player:sendToViewerSlot', { slot });
  return (
    <div className="multiview-slots-container" onClick={e => e.stopPropagation()}>
      {ids.length <= 4 ? ids.map(id => (
        <button key={id} className="multiview-slot-btn active" title={label(id)} aria-label={label(id)}
          onClick={() => play(id)}>{id}</button>
      )) : (
        <select value="" className="multiview-slot-select" aria-label={i18n.t('player:viewLayout')}
          onChange={event => play(Number(event.target.value))}>
          <option value="" disabled>{i18n.t('player:viewerLabel', { slot: '…' })}</option>
          {ids.map(id => <option key={id} value={id}>{label(id)}</option>)}
        </select>
      )}
    </div>
  );
}
