'use client';

import { useState } from 'react';
import Toolbar from './ui/Toolbar';
import ErrorBanner from './ui/ErrorBanner';
import { PLATFORM_LABEL } from './ui/Insight';
import { useResource } from '@/lib/useResource';
import { useConfirmedFetch, StepUpCancelled } from './StepUp';

type Flag = {
  key: string;
  about: string;
  env: string;
  targets: Record<string, { on: boolean; source: 'live' | 'env' | 'default' }>;
  /** Accounts it is on for before everyone. */
  users?: string[];
  /** Share of accounts it is on for before everyone, 0 to 100. Absent on a backend that predates shares. */
  percent?: number;
  /**
   * Whether a list or a share can apply (it has an app target). Only a backend
   * that saves lists and shares sends it, so without it the panel stays hidden:
   * an older backend would save the switches and silently drop the rest.
   */
  forSome?: boolean;
};

/** A Firebase account id, as the backend checks it. */
const UID = /^[A-Za-z0-9_-]{1,128}$/;
/** The steps a rollout usually takes. Any whole number works through the box beside them. */
const STEPS = [0, 1, 10, 25, 50, 100];

/**
 * Feature flags, switched live. A change needs a reason (the audit trail) and
 * can push a config refresh so phones pick it up within minutes instead of on
 * their next home-config fetch.
 *
 * An app flag can also be on for some people before everyone: a share of
 * accounts, chosen accounts, or both (backend docs/FEATURE_FLAGS.md). Targets,
 * shares and accounts are saved together, as one change with one reason.
 */
export default function FlagsEditor() {
  const { data, busy, error, reload } = useResource<{ flags: Flag[] }>('/api/admin/x/flags');
  const [draft, setDraft] = useState<Record<string, Record<string, boolean>>>({});
  const [shares, setShares] = useState<Record<string, number>>({});
  const [adds, setAdds] = useState<Record<string, string[]>>({});
  const [removes, setRemoves] = useState<Record<string, string[]>>({});
  const [addText, setAddText] = useState<Record<string, string>>({});
  const [addError, setAddError] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState('');
  const [push, setPush] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const userChanges = () => {
    const out: Record<string, { add?: string[]; remove?: string[] }> = {};
    for (const key of new Set([...Object.keys(adds), ...Object.keys(removes)])) {
      const change: { add?: string[]; remove?: string[] } = {};
      if (adds[key]?.length) change.add = adds[key];
      if (removes[key]?.length) change.remove = removes[key];
      if (change.add || change.remove) out[key] = change;
    }
    return out;
  };
  const changedKeys = new Set([...Object.keys(draft), ...Object.keys(shares), ...Object.keys(userChanges())]);
  const dirty = changedKeys.size > 0;

  const valueOf = (f: Flag, t: string) => draft[f.key]?.[t] ?? f.targets[t].on;
  const shareOf = (f: Flag) => shares[f.key] ?? f.percent ?? 0;
  const canSome = (f: Flag) => f.forSome === true;

  function clearMsg() { setMsg(null); }

  function toggle(f: Flag, t: string) {
    clearMsg();
    setDraft((d) => {
      const next = { ...d, [f.key]: { ...(d[f.key] ?? {}) } };
      const v = !valueOf(f, t);
      if (v === f.targets[t].on) delete next[f.key][t]; else next[f.key][t] = v;
      if (!Object.keys(next[f.key]).length) delete next[f.key];
      return next;
    });
  }

  function setShare(f: Flag, value: number) {
    clearMsg();
    const v = Math.max(0, Math.min(100, Math.round(value)));
    setShares((s) => {
      const next = { ...s };
      if (v === (f.percent ?? 0)) delete next[f.key]; else next[f.key] = v;
      return next;
    });
  }

  function addAccounts(f: Flag) {
    clearMsg();
    const ids = (addText[f.key] ?? '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    const bad = ids.filter((u) => !UID.test(u));
    if (bad.length) {
      setAddError((e) => ({ ...e, [f.key]: `Not account ids: ${bad.slice(0, 3).join(', ')}` }));
      return;
    }
    setAddError((e) => { const n = { ...e }; delete n[f.key]; return n; });
    const stored = new Set(f.users ?? []);
    // Taking back a pending removal is not an add.
    setRemoves((r) => {
      const left = (r[f.key] ?? []).filter((u) => !ids.includes(u));
      const n = { ...r };
      if (left.length) n[f.key] = left; else delete n[f.key];
      return n;
    });
    setAdds((a) => {
      const list = [...new Set([...(a[f.key] ?? []), ...ids.filter((u) => !stored.has(u))])];
      const n = { ...a };
      if (list.length) n[f.key] = list; else delete n[f.key];
      return n;
    });
    setAddText((t) => ({ ...t, [f.key]: '' }));
  }

  function removeAccount(f: Flag, uid: string) {
    clearMsg();
    if ((adds[f.key] ?? []).includes(uid)) {
      setAdds((a) => {
        const left = (a[f.key] ?? []).filter((u) => u !== uid);
        const n = { ...a };
        if (left.length) n[f.key] = left; else delete n[f.key];
        return n;
      });
      return;
    }
    setRemoves((r) => ({ ...r, [f.key]: [...new Set([...(r[f.key] ?? []), uid])] }));
  }

  function keepAccount(f: Flag, uid: string) {
    clearMsg();
    setRemoves((r) => {
      const left = (r[f.key] ?? []).filter((u) => u !== uid);
      const n = { ...r };
      if (left.length) n[f.key] = left; else delete n[f.key];
      return n;
    });
  }

  function discard() {
    setDraft({}); setShares({}); setAdds({}); setRemoves({}); setAddError({});
  }

  const confirmFetch = useConfirmedFetch();
  async function save() {
    setSaving(true);
    setMsg(null);
    const users = userChanges();
    const body: Record<string, unknown> = { reason: reason.trim(), by: 'admin console', push };
    if (Object.keys(draft).length) body.set = draft;
    if (Object.keys(users).length) body.users = users;
    if (Object.keys(shares).length) body.percent = shares;
    try {
      const r = await confirmFetch<{ ok: boolean; pushed: string | null; errors?: string[] }>(
        `Change ${changedKeys.size} feature flag(s)${push ? ' and tell phones to refetch' : ''}`,
        '/api/admin/x/flags',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      );
      discard();
      setReason('');
      setMsg({ ok: true, text: push ? (r.pushed ? 'Saved. Phones were told to refetch.' : 'Saved, but the refresh push failed.') : 'Saved. Phones pick it up on their next config fetch.' });
      await reload();
    } catch (e: any) {
      setMsg({ ok: false, text: e instanceof StepUpCancelled ? 'Not saved: the password check was cancelled.' : e?.message ?? 'Save failed' });
    } finally {
      setSaving(false);
    }
  }

  /** "On for 10% of accounts and 3 chosen accounts", or null when it is on for nobody early. */
  function someSummary(f: Flag): string | null {
    const share = shareOf(f);
    const count = (f.users ?? []).length + (adds[f.key]?.length ?? 0) - (removes[f.key]?.length ?? 0);
    const parts: string[] = [];
    if (share > 0) parts.push(share === 100 ? 'every account' : `${share}% of accounts`);
    if (count > 0) parts.push(`${count} chosen account${count === 1 ? '' : 's'}`);
    return parts.length ? `On early for ${parts.join(' and ')}` : null;
  }

  return (
    <div>
      <Toolbar><button onClick={() => reload()} disabled={busy}>{busy ? '…' : '↻ Reload'}</button></Toolbar>
      <ErrorBanner message={error} onRetry={() => reload()} busy={busy} />
      <div className="card">
        {(data?.flags ?? []).map((f) => {
          const some = canSome(f);
          const share = shareOf(f);
          const shareChanged = shares[f.key] !== undefined;
          const listed = [...(f.users ?? []), ...(adds[f.key] ?? [])];
          const summary = some ? someSummary(f) : null;
          const isOpen = open[f.key] ?? false;
          return (
            <div className="flag-row" key={f.key}>
              <div>
                <div className="mono" style={{ fontSize: 14, color: 'var(--text)' }}>{f.key}</div>
                <div className="note" style={{ marginTop: 4 }}>{f.about}</div>
                <div className="muted-2" style={{ fontSize: 11, marginTop: 4 }}>
                  Env fallback <span className="mono">{f.env}</span>
                </div>
              </div>
              <div className="flag-targets">
                {Object.entries(f.targets).map(([t, s]) => {
                  const on = valueOf(f, t);
                  const changed = draft[f.key]?.[t] !== undefined;
                  return (
                    <button key={t} className={`switch${on ? ' on' : ''}${changed ? ' dirty' : ''}`} onClick={() => toggle(f, t)} title={`Now: ${s.on ? 'on' : 'off'} (from ${s.source})`}>
                      {PLATFORM_LABEL[t] ?? t}: {on ? 'on' : 'off'}
                      <span className="muted-2">· {changed ? 'changed' : s.source}</span>
                    </button>
                  );
                })}
              </div>

              {some && (
                <div className="flag-some">
                  <button
                    type="button"
                    className="flag-some-toggle"
                    aria-expanded={isOpen}
                    onClick={() => setOpen((o) => ({ ...o, [f.key]: !isOpen }))}
                  >
                    <span aria-hidden="true">{isOpen ? '▾' : '▸'}</span> Before everyone
                    <span className={summary ? 'flag-some-on' : 'muted-2'}>{summary ?? 'Nobody early'}</span>
                  </button>

                  {isOpen && (
                    <div className="flag-some-body">
                      <div className="flag-some-line">
                          <span className="flag-some-label">Share of accounts</span>
                          <div className="seg" role="group" aria-label={`${f.key}: share of accounts`}>
                            {[...new Set([...STEPS, share])].sort((a, b) => a - b).map((step) => (
                              <button
                                key={step}
                                type="button"
                                className={`${share === step ? 'active' : ''}${share === step && shareChanged ? ' dirty' : ''}`}
                                aria-pressed={share === step}
                                onClick={() => setShare(f, step)}
                              >
                                {step === 0 ? 'Off' : `${step}%`}
                              </button>
                            ))}
                          </div>
                          <label className="flag-some-number">
                            <span className="muted-2">Other</span>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={1}
                              value={share}
                              onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setShare(f, v); }}
                              aria-label={`${f.key}: share of accounts, percent`}
                            />
                            <span className="muted-2">%</span>
                          </label>
                        </div>

                      <div className="flag-some-line">
                        <span className="flag-some-label">Chosen accounts</span>
                        {listed.length === 0 && <span className="muted-2" style={{ fontSize: 13 }}>None</span>}
                        <div className="chips" style={{ marginTop: 0 }}>
                          {listed.map((uid) => {
                            const leaving = (removes[f.key] ?? []).includes(uid);
                            const coming = (adds[f.key] ?? []).includes(uid);
                            return (
                              <span key={uid} className={`chip mono${coming ? ' chip-new' : ''}${leaving ? ' chip-leaving' : ''}`}>
                                {uid}
                                {leaving ? (
                                  <button type="button" className="chip-undo" onClick={() => keepAccount(f, uid)} aria-label={`Keep ${uid}`} title="Keep">↺</button>
                                ) : (
                                  <button type="button" onClick={() => removeAccount(f, uid)} aria-label={`Take ${uid} off`} title="Take off">✕</button>
                                )}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                      <div className="form-row" style={{ marginTop: 8 }}>
                        <input
                          type="text"
                          value={addText[f.key] ?? ''}
                          onChange={(e) => setAddText((t) => ({ ...t, [f.key]: e.target.value }))}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addAccounts(f); } }}
                          placeholder="Account ids (Firebase uid), separated by spaces or commas"
                          aria-label={`${f.key}: account ids to add`}
                        />
                        <button type="button" className="btn-ghost" onClick={() => addAccounts(f)} disabled={!(addText[f.key] ?? '').trim()}>Add</button>
                      </div>
                      {addError[f.key] && <p className="warn-text" style={{ fontSize: 13, marginTop: 6 }}>{addError[f.key]}</p>}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {data && !data.flags.length && <p className="empty">No flags defined.</p>}

        <div className="form-row">
          <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required, kept in the history)" />
          <label style={{ fontSize: 13 }}>
            <input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)} /> Tell phones now
          </label>
          <button className="btn-send" disabled={!dirty || !reason.trim() || saving} onClick={save}>
            {saving ? 'Saving…' : 'Save'}
          </button>
          {dirty && <button className="btn-ghost" onClick={discard}>Discard</button>}
        </div>
        {msg && <p className={msg.ok ? 'ok-text' : 'warn-text'} style={{ fontSize: 13, marginTop: 10 }}>{msg.text}</p>}
      </div>
      <p className="note">
        &quot;live&quot; is a value set here, &quot;env&quot; comes from the server&apos;s environment, &quot;default&quot; is the code&apos;s default.
        Changes apply to the environment shown in the sidebar.
      </p>
      <p className="note">
        Before everyone: an app flag can be on for a share of accounts or for chosen accounts while it is off for the rest. It only adds:
        a target switched on above is on for everyone, and it never turns on a server target. Each account has one place for every flag,
        so moving from 10% to 50% keeps the first tenth, and two flags at the same share reach the same people (National Rail&apos;s
        switch and its mode tile must agree). Signed-out phones never count; every app user is signed in.
      </p>
    </div>
  );
}
