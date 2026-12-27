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

type Action = 'test' | 'send' | 'auto' | 'forget';
type Device = { host: string; name: string; kind: 'tv' | 'phone' | 'tablet'; paired: boolean };
type Comparison = { session: string; digits: string; name: string; approved?: boolean };
type Reply = Status & { session?: string; approved?: boolean };

function dismiss(id: string) {
  void invoke('tv_accounts', { action: 'cancel', id }).catch(() => {});
}

function DeviceIcon({ kind }: Pick<Device, 'kind'>) {
  const width = kind === 'tv' ? 20 : kind === 'tablet' ? 16 : 12;
  return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <rect x={(24 - width) / 2} y={kind === 'tv' ? 4 : 2} width={width} height={kind === 'tv' ? 13 : 20} rx={2} />
    <path d={kind === 'tv' ? 'M12 17v3M8 20h8' : 'M11 19h2'} />
  </svg>;
}

export function TvAccounts({ sources }: { sources: Source[] }) {
  const { i18n } = useTranslation();
  const t = (en: string, pt: string) => i18n.language.startsWith('pt') ? pt : en;
  const [status, setStatus] = useState<Status>({});
  const [address, setAddress] = useState('');
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [manual, setManual] = useState(false);
  const active = useRef('');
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
    return () => {
      sequence.current++;
      if (active.current) dismiss(active.current);
      active.current = '';
    };
  }, [refresh]);

  const pending = status.pending?.length ?? 0;
  useEffect(() => {
    if (!pending || busy) return;
    const timer = window.setInterval(() => { void refresh(false); }, 8000);
    return () => window.clearInterval(timer);
  }, [busy, pending, refresh]);

  useEffect(() => {
    if (busy || comparison || problem === 'storage') return;
    let stopped = false;
    let timer: number;
    async function scan() {
      if (!document.hidden) {
        try {
          const result = await invoke<{ devices: Device[]; host?: string }>('tv_accounts', { action: 'discover' });
          if (stopped) return;
          setDevices(result.devices);
          if (result.host && result.host !== status.host) {
            setStatus(old => ({ ...old, host: result.host, problem: undefined }));
            setAddress(result.host);
          }
        } catch {
          if (!stopped) setDevices([]);
        }
      }
      if (!stopped) timer = window.setTimeout(scan, status.host ? 20000 : 5000);
    }
    void scan();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [busy, comparison, status.host, problem]);

  async function begin(host: string, name: string) {
    if (busy || comparison) return;
    const current = ++sequence.current;
    setBusy(true);
    setProblem('');
    setNotice('');
    try {
      const result = await invoke<Pick<Comparison, 'session' | 'digits'>>('tv_accounts', { action: 'begin', host });
      if (current !== sequence.current) return dismiss(result.session);
      active.current = result.session;
      setComparison({ ...result, name });
    } catch (error) {
      if (current === sequence.current) setProblem(String(error));
    } finally {
      if (current === sequence.current) setBusy(false);
    }
  }

  const check = useCallback(async (action: 'approve' | 'wait', id: string) => {
    if (id !== active.current) return;
    if (action === 'approve') {
      setComparison(old => old && ({ ...old, approved: true }));
    }
    try {
      const reply = await invoke<Reply>('tv_accounts', { action, id });
      if (id !== active.current || reply.session) return;
      active.current = '';
      setComparison(null);
      setManual(false);
      setStatus(reply);
      setAddress(reply.host || '');
    } catch (error) {
      if (id === active.current) {
        active.current = '';
        dismiss(id);
        setComparison(null);
        setProblem(String(error));
      }
    }
  }, []);

  const session = comparison?.session;
  useEffect(() => {
    if (!session) return;
    let timer: number;
    async function poll(id: string) {
      await check('wait', id);
      if (active.current === id) timer = window.setTimeout(() => void poll(id), 750);
    }
    timer = window.setTimeout(() => void poll(session), 750);
    return () => window.clearTimeout(timer);
  }, [session, check]);

  function decline() {
    const id = active.current;
    active.current = '';
    setComparison(null);
    if (id) dismiss(id);
    void refresh(false);
  }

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
      if (action === 'forget') { setManual(false); setDevices(null); }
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
    expired: t('Pairing declined or timed out. Try again.', 'O pedido foi recusado ou expirou. Tenta novamente.'),
    unavailable: t('Update Android to 2.8 or later and disconnect any previous PC first.',
      'Atualiza o Android para a versão 2.8 ou posterior e desliga o PC anterior na app.'),
    offline: t('Open ynoTV on the same network and check the device address.', 'Abre a ynoTV na mesma rede e verifica o endereço do dispositivo.'),
    authentication: status.host
      ? t('Check the address or disconnect and pair again on both devices.', 'Confirma o endereço ou desliga e volta a emparelhar nos dois dispositivos.')
      : t('Could not verify this device. Try again.', 'Não foi possível verificar o dispositivo. Tenta novamente.'),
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
      {comparison ? <div className="tv-comparison" role="status">
        <strong>{comparison.name}</strong>
        <output dir="ltr">{comparison.digits}</output>
        <p>{comparison.approved
          ? t('Waiting for confirmation on Android…', 'A aguardar confirmação no Android…')
          : t('Check both screens. Confirm on both devices within 60 seconds only if the five digits match.',
            'Compara os dois ecrãs. Se os cinco dígitos forem iguais, confirma em ambos no prazo de 60 segundos.')}</p>
        <div>
          <button type="button" className="sync-btn" onClick={decline}>{t('Cancel', 'Cancelar')}</button>
          {!comparison.approved && <button type="button" className="add-btn"
            onClick={() => void check('approve', comparison.session)}>{t('Digits match', 'Os dígitos coincidem')}</button>}
        </div>
      </div> : <>
        <p>{paired
          ? t('Keep ynoTV open to receive accounts. Choose one in Accounts from PC when you want to switch.',
            'Mantém a ynoTV aberta para receber contas. Escolhe uma em “Accounts from PC” quando quiseres mudar.')
          : t('Open ynoTV on the same network, then choose your TV, phone or tablet.',
            'Abre a ynoTV na mesma rede e escolhe a tua TV, telemóvel ou tablet.')}</p>
        {!paired && <div className="tv-discovery" aria-live="polite">
          {devices === null ? <p>{t('Looking for devices…', 'A procurar dispositivos…')}</p>
            : devices.length === 0 && <p>{t('No devices found yet. Searching automatically…',
              'Ainda não encontrámos dispositivos. A pesquisa continua automaticamente…')}</p>}
          {devices?.map(device => <div key={device.host} className="tv-account">
            <DeviceIcon kind={device.kind} />
            <div>
              <strong>{device.name || 'Android'}</strong>
              <small>{device.kind === 'phone' ? t('Phone', 'Telemóvel') : device.kind === 'tv' ? 'Android TV' : 'Tablet'}
                {' · '}{device.host}</small>
            </div>
            {device.paired ? <small>{t('Already paired', 'Já emparelhado')}</small> :
              <button type="button" className="add-btn" disabled={busy}
                onClick={() => void begin(device.host, device.name + ' · ' + device.host)}>{t('Pair', 'Emparelhar')}</button>}
          </div>)}
        </div>}
        <button type="button" className="tv-manual" aria-expanded={manual} onClick={() => setManual(!manual)}>
          {manual ? t('Hide IP address', 'Ocultar endereço IP') : t('Enter IP manually', 'Introduzir IP manualmente')}
        </button>
        {manual && <>
          <p>{t('Find the address in Accounts from PC on Android.', 'Encontra o endereço em “Accounts from PC” no Android.')}</p>
          <form className="tv-address" autoComplete="off" onSubmit={event => {
            event.preventDefault();
            void (paired ? run('test', { host: address }) : begin(address, 'Android · ' + address));
          }}>
            <label>{t('Android IP address', 'IP do Android')}
              <input required value={address} maxLength={15} spellCheck={false} inputMode="decimal" placeholder="192.168.1.20"
                onChange={event => setAddress(event.target.value)} />
            </label>
            <button type="submit" className="add-btn" disabled={busy}>{paired
              ? t('Test and save', 'Testar e guardar') : t('Pair device', 'Emparelhar dispositivo')}</button>
          </form>
        </>}
      </>}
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
