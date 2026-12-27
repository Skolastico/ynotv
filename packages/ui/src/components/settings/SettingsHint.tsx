/** Keep the same explanation available on pointer hover and keyboard focus. */
export function SettingsHint({ text }: { text: string }) {
  return (
    <span className="epg-tooltip" tabIndex={0} role="img" aria-label={text}>
      <span className="epg-tooltip-icon">?</span>
      <span className="epg-tooltip-content" aria-hidden="true">{text}</span>
    </span>
  );
}
