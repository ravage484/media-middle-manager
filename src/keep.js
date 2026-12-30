import { useEffect, useState } from 'react';
import { api } from './api.js';

// The Keep list ("leave this out of Stale") is shared by every screen: a change made in the Stale tab shows on a title's window,
// and the other way round, without each screen asking the server again.
let map = null; // key -> the date it was marked, or null until first loaded
let loading = null;
const subs = new Set();
const emit = () => subs.forEach((f) => f());

const load = () => (loading ||= api.keepList().then((d) => { map = d.keep; emit(); }).catch(() => { map = map || {}; emit(); }).finally(() => { loading = null; }));

// keys: a title key or a list of them. The server takes at most 1000 at a time, and "Select all" can be more than that.
export async function saveKeep(keys, on) {
  const list = Array.isArray(keys) ? keys : [keys];
  for (let i = 0; i < list.length; i += 1000) {
    map = (await api.keepSet(list.slice(i, i + 1000), on)).keep;
    emit();
  }
}

export function useKeep() {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    subs.add(f);
    if (!map) load();
    return () => subs.delete(f);
  }, []);
  return {
    map: map || {},
    ready: !!map,
    isKept: (key) => !!map?.[key],
    set: saveKeep,
  };
}
