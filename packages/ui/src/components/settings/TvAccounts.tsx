import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { invoke } from '@tauri-apps/api/core';
import type { Source } from '@ynotv/core';
import './TvAccounts.css';

type Status = {
  host?: string;
  automatic?: string[];
  delivered?: string[];
  pending?: string[];
  problem?: string;
};

type Action = 'pair' | 'test' | 'send' | 'auto' | 'forget';

export function TvAccounts({ sources }: { sources: Source[] }) {
  const { i18n } = useTranslation();
  const t = (en: string, pt: string) => i18n.language.startsWith('pt') ? pt : en;
  const [status, setStatus] = useState<Status>({});
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(true);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmForget, setConfirmForget] = useState(false);
  const sequence = useRef(0);

  const refresh = useCallback(async (initial: boolean) => {
    const current = ++sequence.current;
    try {
      const result = await invoke<Status>('tv_accounts', { action: 'status' });
      if (current !== sequence.current) return;
      setStatus(result);
      if (initial) setAddress(result.host || '');
    } catch {
      if (current === sequence.current) setProblem('storage');
    } finally {
      if (initial && current === sequence.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh(true);
    return () => { sequence.current++; };
  }, [refresh]);

  const pending = status.pending?.length ?? 0;
  useEffect(() => {
    if (!pending || busy) return;
    const timer = window.setInterval(() => { void refresh(false); }, 8000);
    return () => window.clearInterval(timer);
  }, [busy, pending, refresh]);

  async function run(action: Action, fields: Record<string, unknown> = {}) {
    if (busy) return;
    ++sequence.current;
    setBusy(true);
    setProblem('');
    setNotice('');
    setConfirmForget(false);
    try {
      const result = await invoke<Status>('tv_accounts', { action, ...fields });
      setStatus(result);
      setAddress(result.host || '');
      setCode('');
      if (action === 'test') setNotice(t('Device connected.', 'Dispositivo ligado.'));
      if (action === 'send') setNotice(t('Saved on the device.', 'Conta guardada no dispositivo.'));
    } catch (error) {
      setProblem(String(error));
    } finally {
      setBusy(false);
    }
  }

  const errors: Record<string, string> = {
    address: t('Enter the local IPv4 address shown on your Android device.', 'Introduz o endereço IPv4 local apresentado no dispositivo.'),
    code: t('Enter all 32 characters of the code.', 'Introduz os 32 caracteres do código.'),
    offline: t('Open ynoTV on the same network and check the device address.', 'Abre a ynoTV na mesma rede e verifica o endereço do dispositivo.'),
    authentication: status.host
      ? t('Check the address or disconnect and pair again on both devices.', 'Confirma o endereço ou desliga e volta a emparelhar nos dois dispositivos.')
      : t('Check the code or request a new one on the device.', 'Confirma o código ou pede um novo no dispositivo.'),
    limit: t('Device account limit reached. Remove an account or send fewer at once.', 'Limite atingido. Remove uma conta no dispositivo ou envia menos de cada vez.'),
    invalid: t('Check the account URL and credentials in Sources.', 'Confirma o endereço e os dados da conta nas fontes.'),
    storage: t('Could not access saved data. Check storage on both devices.', 'Não foi possível aceder aos dados. Verifica o armazenamento nos dois dispositivos.'),
  };
  const error = problem || status.problem;
  const supported = sources.filter(s => s.type === 'xtream' || s.type === 'stalker'
    || (s.type === 'm3u' && /^https?:\/\//i.test(s.url)));
  const paired = !!status.host;

  return (
    <section className="settings-section tv-accounts" aria-busy={busy}>
      <div className="section-header">
        <h3>{paired ? 'Android · ' + status.host : t('Pair an Android device', 'Emparelhar um dispositivo Android')}</h3>
        {(paired || problem === 'storage') && <button className="sync-btn" disabled={busy}
          onClick={() => setConfirmForget(!confirmForget)}>{t('Forget device', 'Esquecer dispositivo')}</button>}
      </div>
      {confirmForget && <div className="tv-forget">
        <p>{t('Stop all automatic sends? Accounts already on the device will stay there.',
          'Parar todos os envios automáticos? As contas já guardadas no dispositivo vão permanecer lá.')}</p>
        <button className="sync-btn" onClick={() => setConfirmForget(false)}>{t('Cancel', 'Cancelar')}</button>
        <button className="add-btn" onClick={() => void run('forget')}>{t('Forget device', 'Esquecer dispositivo')}</button>
      </div>}
      <p>{paired
        ? t('Keep ynoTV open on the device to receive accounts. Choose one in Accounts from PC when you want to switch.',
          'Mantém a ynoTV aberta no dispositivo para receber contas. Escolhe uma em “Accounts from PC” quando quiseres mudar.')
        : t('On Android TV, a phone or a tablet, open Add source or My source, then Accounts from PC → Pair with PC. Connect both devices to the same network.',
          'Na Android TV, no telemóvel ou no tablet, abre “Add source” ou “My source” e escolhe “Accounts from PC” → “Pair with PC”. Liga os dois dispositivos à mesma rede.')}</p>
      <form className="tv-address" autoComplete="off" onSubmit={event => {
        event.preventDefault();
        void (paired ? run('test', { host: address }) : run('pair', { host: address, code }));
      }}>
        <label>{t('Device address', 'Endereço do dispositivo')}
          <input required value={address} maxLength={15} spellCheck={false} inputMode="decimal" placeholder="192.168.1.20"
            onChange={event => setAddress(event.target.value)} />
        </label>
        {!paired && <label>{t('Pairing code', 'Código de emparelhamento')}
          <input required type="password" autoComplete="one-time-code" value={code} spellCheck={false} maxLength={48}
            onChange={event => setCode(event.target.value)} placeholder="ABCD 1234 …" />
        </label>}
        <button type="submit" className="add-btn" disabled={busy}>{paired
          ? t('Test and save', 'Testar e guardar') : t('Pair device', 'Emparelhar dispositivo')}</button>
      </form>
      {error && <p role="alert">{errors[error] || errors.offline}</p>}
      <div role="status">{notice}</div>
      {paired && <>
        <h3>{t('Send accounts', 'Enviar contas')}</h3>
        <p>{t('Turn on Automatic to send an account now and whenever you edit it. If the TV is offline, ynoTV retries while the PC app is open. Only primary credentials and the guide URL are sent.',
          'O envio automático envia a conta agora e sempre que a editares. Se a TV estiver desligada, a app do PC volta a tentar enquanto estiver aberta. Só seguem os dados da conta principal e o endereço do guia.')}</p>
        {!supported.length && <p>{t('Add an Xtream, Stalker (MAC) or online M3U source first.',
          'Adiciona uma fonte Xtream, Stalker (MAC) ou M3U online.')}</p>}
        {supported.map(source => (
          <div className="tv-account" key={source.id}>
            <div>
              <strong>{source.name}</strong>
              <small>{source.type === 'stalker' ? 'Stalker (MAC)' : source.type === 'xtream' ? 'Xtream' : 'M3U'}
                {' · '}{status.pending?.includes(source.id) ? t('Queued', 'Pendente')
                  : status.delivered?.includes(source.id) ? t('Sent', 'Enviada') : t('Not sent', 'Por enviar')}</small>
            </div>
            <label><input disabled={busy} type="checkbox" checked={status.automatic?.includes(source.id) ?? false}
              aria-label={t('Automatic for ', 'Automático para ') + source.name}
              onChange={event => void run('auto', { id: source.id, enabled: event.target.checked })} />
              {t('Automatic', 'Automático')}</label>
            <button type="button" className="sync-btn" disabled={busy}
              aria-label={t('Send now ', 'Enviar agora ') + source.name}
              onClick={() => void run('send', { id: source.id })}>{t('Send now', 'Enviar agora')}</button>
          </div>
        ))}
      </>}
    </section>
  );
}
