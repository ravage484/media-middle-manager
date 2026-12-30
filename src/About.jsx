import { useEffect, useState } from 'react';
import { api } from './api.js';
import { VERSION, REPO } from './version.js';

export default function About() {
  const [server, setServer] = useState(null);
  const [asked, setAsked] = useState(false); // "Update now" was clicked on this page
  const [error, setError] = useState('');
  const [restarting, setRestarting] = useState(null); // when the process being replaced started
  useEffect(() => { api.about().then(setServer).catch(() => setServer({ error: true })); }, []);
  const stale = server?.version && server.version !== VERSION; // a cached page from before the server was updated
  const u = server?.update;
  const updating = u?.state === 'requested' || u?.state === 'running';

  // While the updater works, keep asking. When the server comes back on the new version, the page reloads itself.
  useEffect(() => {
    if (!updating) return undefined;
    const from = server.version;
    const id = setInterval(() => {
      api.about().then((s) => (s.version === from ? setServer(s) : window.location.reload())).catch(() => {}); // no answer: it is restarting
    }, 3000);
    return () => clearInterval(id);
  }, [updating]);

  const update = async () => {
    if (!window.confirm(`Update to version ${u.latest.replace(/^v/, '')}?\n\nThe system packages and Node.js are updated too, and the app restarts.`)) return;
    setError('');
    try { const next = await api.update(); setAsked(true); setServer((s) => ({ ...s, update: next })); } catch (e) { setError(e.message); }
  };

  // The page reloads once a new process answers. One that has not after a minute is not coming back by itself.
  useEffect(() => {
    if (!restarting) return undefined;
    const began = Date.now();
    const id = setInterval(() => {
      if (Date.now() - began > 60000) {
        setRestarting(null);
        setError('The app has not come back. Check it in the container with journalctl -u media-middle-manager.');
        return;
      }
      api.about().then((s) => { if (s.started !== restarting) window.location.reload(); }).catch(() => {}); // no answer yet
    }, 1000);
    return () => clearInterval(id);
  }, [restarting]);

  const restart = async () => {
    if (!window.confirm('Restart the app?\n\nAnything it is doing right now, such as a delete or a sync, is cut off.')) return;
    setError('');
    try { await api.restart(); setRestarting(server.started); } catch (e) { setError(e.message); }
  };

  return (
    <div className="sgroup">
      <h3>Media Middle Manager</h3>
      <p className="dim">One place to browse and manage your whole media stack.</p>
      <dl className="about">
        <div><dt>Version</dt><dd>{VERSION}</dd></div>
        <div><dt>Server</dt><dd>{server?.version ? `${server.version} (Node ${server.node})` : server?.error ? 'unavailable' : 'Loading…'}</dd></div>
        <div><dt>Source</dt><dd><a href={REPO} target="_blank" rel="noopener noreferrer">github.com/ravage484/media-middle-manager</a></dd></div>
        <div><dt>Releases</dt><dd><a href={`${REPO}/releases`} target="_blank" rel="noopener noreferrer">Release notes and downloads</a></dd></div>
      </dl>
      {server?.canRestart && !updating && <p><button onClick={restart} disabled={!!restarting}>{restarting ? 'Restarting…' : 'Restart app'}</button></p>}
      {u?.latest && !updating && (
        <div className="notice">
          <p>Version {u.latest.replace(/^v/, '')} is available. <a href={`${REPO}/releases/tag/${u.latest}`} target="_blank" rel="noopener noreferrer">Release notes</a></p>
          {u.canUpdate
            ? <button className="primary" onClick={update}>Update now</button>
            : <p className="dim">To install it, run <code>update</code> in the container console, or follow the manual install steps in the README.</p>}
        </div>
      )}
      {updating && <div className="notice" role="status">Updating. This can take several minutes, and the page reloads when the new version is running.</div>}
      {u?.state === 'failed' && u.latest && <div className="notice bad">The last update did not finish. To see why, run <code>journalctl -u media-middle-manager-update</code> in the container.</div>}
      {u?.state === 'done' && u.latest && asked && <div className="notice bad">The updater finished, but the version did not change. Run <code>update</code> in the container console to see why.</div>}
      {error && <div className="notice bad">{error}</div>}
      {stale && <div className="notice bad">This page (version {VERSION}) is older than the server (version {server.version}). Reload the page to get the new interface.</div>}
    </div>
  );
}
