import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import Icon from './Icon.jsx';
import { useTopEscape } from './useTopEscape.js';

const KINDS = [['franchise', 'Franchises'], ['genre', 'Genre blends']];
const SHOWN = 8; // titles named per suggestion; a genre can hold hundreds

// Collections Plex does not have yet (film franchises and blended genres you have two or more of), each made with one press, and
// the ones made here. Automatic updating is off unless ticked.
export default function Suggestions({ onClose, onChanged }) {
  const [data, setData] = useState(null);
  const [find, setFind] = useState('');
  const [ticked, setTicked] = useState(new Set()); // suggestions to keep updated once made
  const [busy, setBusy] = useState(null); // the suggestion being made, or 'read'
  const [done, setDone] = useState('');
  const [err, setErr] = useState('');
  const ref = useRef(null);
  useTopEscape(ref, onClose);

  const load = () => api.suggestions().then(setData).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  const run = async (id, work) => {
    setBusy(id); setErr(''); setDone('');
    try { await work(); onChanged?.(); } catch (e) { setErr(e.message); }
    await load(); // also after a failure: a collection can have been made before it
    setBusy(null);
  };
  const create = (s) => run(s.id, async () => {
    const r = await api.createSuggestion(s.id, ticked.has(s.id));
    setDone(r.created.length ? `Made “${r.name}” in ${r.created.join(' and ')}.` : `Plex already has a collection called “${r.name}”. It was left as it is.`);
  });
  const tick = (id, on) => setTicked((t) => { const n = new Set(t); on ? n.add(id) : n.delete(id); return n; });
  const read = () => run('read', async () => {
    const r = await api.plexSync();
    if (r.lastError) throw new Error(r.lastError);
  });

  const f = find.trim().toLowerCase();
  const list = data?.suggestions.filter((s) => !f || s.name.toLowerCase().includes(f)) ?? [];

  return (
    <div className="overlay" ref={ref} data-layer onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-label="Suggested collections">
        <h2>Suggested collections</h2>
        <div className="dim">Franchises and genre blends with two or more films in Plex and no collection yet. Tick “Update automatically” to have a collection get new films.</div>
        {!data && !err && <div className="dim">Loading…</div>}
        {data?.suggestions.length > 6 && <input placeholder={`Search ${data.suggestions.length} suggestions…`} value={find} onChange={(e) => setFind(e.target.value)} />}
        {data && (
          <div className="suggestions">
            {KINDS.map(([kind, heading]) => list.some((s) => s.kind === kind) && (
              <section key={kind}>
                <h3>{heading}</h3>
                {list.filter((s) => s.kind === kind).map((s) => (
                  <div className="suggestion" key={s.id}>
                    <div>
                      <b>{s.name}</b> <small className="dim">{s.titles.length} films · {s.libraries.join(', ')}</small>
                      <div className="dim">{s.titles.slice(0, SHOWN).map((t) => `${t.title} (${t.year})`).join(', ')}{s.titles.length > SHOWN && ` and ${s.titles.length - SHOWN} more`}</div>
                    </div>
                    <label><input type="checkbox" checked={ticked.has(s.id)} disabled={busy !== null} onChange={(e) => tick(s.id, e.target.checked)} /> Update automatically</label>
                    <button className="primary" disabled={busy !== null} onClick={() => create(s)}>{busy === s.id ? 'Creating…' : 'Create'}</button>
                  </div>
                ))}
              </section>
            ))}
            {data.made.length > 0 && (
              <section>
                <h3>Made here</h3>
                {data.made.map((k) => (
                  <div className="suggestion" key={k.ratingKey}>
                    <div>
                      <b>{k.name}</b> <small className="dim">{k.films} films · {k.section}</small>
                      {k.lastAdded && <div className="dim">Added {k.lastAdded.titles.join(', ')}{k.lastAdded.count > k.lastAdded.titles.length && ` and ${k.lastAdded.count - k.lastAdded.titles.length} more`} on {new Date(k.lastAdded.at).toLocaleDateString()}</div>}
                      {k.auto && k.lastError && <div className="warn">Last update failed: {k.lastError}</div>}
                    </div>
                    <label><input type="checkbox" checked={k.auto} disabled={busy !== null} onChange={(e) => run(k.ratingKey, () => api.setAutoUpdate(k.ratingKey, e.target.checked))} /> Update automatically</label>
                  </div>
                ))}
              </section>
            )}
            {!list.length && <div className="dim">{!data.read ? 'Plex has not been read yet.' : data.suggestions.length ? 'No match.' : 'Nothing to suggest right now.'}</div>}
          </div>
        )}
        {done && <div className="notice">{done}</div>}
        {err && <div className="notice bad">{err}</div>}
        <div className="buttons">
          {data && <button className="withicon" disabled={busy !== null} onClick={read}><Icon name="refresh" size={14} />{busy === 'read' ? 'Reading Plex…' : 'Read Plex again'}</button>}
          <span className="spacer" />
          <button onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
