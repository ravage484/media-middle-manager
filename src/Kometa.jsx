import { useEffect, useState } from 'react';
import { api } from './api.js';
import ServiceIcon from './ServiceIcon.jsx';

const when = (iso) => new Date(iso).toLocaleString();

// Kometa has nothing to connect to, so instead of a card with an address and a key, it is told where to send its webhooks.
export default function Kometa() {
  const [k, setK] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { api.kometa().then(setK).catch((e) => setErr(e.message)); }, []);

  const url = k && `${window.location.origin}/api/hooks/kometa?token=${k.token}`;
  const yaml = url && ['webhooks:', ...['run_start', 'run_end', 'error'].map((e) => `  ${e}: ${url}`)].join('\n');
  const run = k?.last;
  const c = run?.counts;

  return (
    <section className="sgroup">
      <h3 className="dhead"><ServiceIcon type="kometa" size={36} /> Kometa</h3>
      <p className="dim">Collections and overlays in Plex. Kometa runs on its own schedule and tells this app how each run went.</p>
      {err && <div className="notice bad">{err}</div>}
      {k && (
        <div className="syncbox">
          <p>
            {!run && 'Nothing received from Kometa yet.'}
            {run?.finishedAt && <>Last run finished {when(run.finishedAt)}.</>}
            {run && !run.finishedAt && run.startedAt && <>A run started {when(run.startedAt)}; it has not reported finishing.</>}
            {c && <><br />Collections: {c.created} created, {c.modified} changed, {c.deleted} deleted. Items: {c.added} added, {c.removed} removed.</>}
          </p>
          {run?.errors.map((e, i) => <p className="warn" key={i}>{e}</p>)}
          <details>
            <summary>Setup: add this to Kometa&apos;s config.yml</summary>
            <p><code className="url" style={{ display: 'block', whiteSpace: 'pre-wrap' }}>{yaml}</code></p>
            {navigator.clipboard && <button onClick={() => navigator.clipboard.writeText(yaml)}>Copy</button>}
            <p className="dim">
              If you already have a <code>webhooks:</code> block, add the address to it (each event also takes a list). The address must be
              one Kometa can reach, so replace the host if it runs elsewhere. The token is the same one the other webhooks use
              (<b>New token…</b> under Library sync changes it); keep it private.
            </p>
          </details>
        </div>
      )}
    </section>
  );
}
