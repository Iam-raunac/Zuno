import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, ArrowDown, ArrowUpRight, Building2, Check, ChevronDown, CircleHelp, DoorOpen, LayoutDashboard, Link2, Menu, Plus, Search, Settings, ShieldCheck, UserRoundPlus, Users, X } from 'lucide-react';
import './styles.css';

type Role = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';
type Workspace = { id: string; name: string; slug: string; role: Role; memberCount: number };
type User = { id: string; email: string };
type Member = { membershipId: string; role: Role; joinedAt: string; user: User };
type Invite = { id: string; email: string; role: Role; expiresAt: string; acceptedAt?: string; revokedAt?: string };
type Event = { id: string; actorEmail: string; action: string; target: string; createdAt: string };
type Page = 'Overview' | 'Members' | 'Invitations' | 'Activity' | 'Settings';
type Dialog = 'workspace' | 'invite' | 'link' | 'remove' | null;

let token = '';
let refreshing: Promise<boolean> | undefined;
let sessionGeneration = 0;
class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function refresh() {
  if (!refreshing) {
    const generation = sessionGeneration;
    refreshing = fetch('/api/refresh', { method: 'POST' }).then(async r => {
      if (generation !== sessionGeneration) return false;
      if (r.status === 401) { token = ''; return false; }
      if (!r.ok) throw new ApiError(r.status, 'Session service temporarily unavailable');
      token = (await r.json()).accessToken;
      return true;
    }).finally(() => { refreshing = undefined; });
  }
  return refreshing;
}

async function api<T>(path: string, method = 'GET', body?: unknown, retry = true): Promise<T> {
  const sent = token;
  const r = await fetch('/api' + path, {
    method, headers: {
      ...(sent ? { Authorization: 'Bearer ' + sent } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (r.status === 401 && retry && !['/login', '/signup', '/logout'].includes(path)) {
    if ((token && token !== sent) || await refresh()) return api(path, method, body, false);
  }
  if (r.status === 204) return undefined as T;
  const data = await r.json();
  if (!r.ok) throw new ApiError(r.status, data.details?.[0]?.message ?? data.error ?? 'Request failed');
  return data;
}

const labels: Record<string, string> = {
  INVITE_CREATED: 'Invitation created', INVITE_REVOKED: 'Invitation revoked',
  INVITE_ACCEPTED: 'Invitation accepted', ROLE_CHANGED: 'Role changed', MEMBER_REMOVED: 'Member removed',
  WORKSPACE_CREATED: 'Workspace created', WORKSPACE_RENAMED: 'Workspace renamed',
};
const initials = (str: string) => str.replace(/@.*/, '').split(/[ ._\-]+/).map(s => s[0]).join('').slice(0, 2).toUpperCase();
const date = (str: string) => new Date(str).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const title = (str: string) => str[0] + str.slice(1).toLowerCase();
const staff = (role?: Role) => role === 'OWNER' || role === 'ADMIN';
const canEdit = (mine: Role, theirs: Role) => theirs !== 'OWNER' && (mine === 'OWNER' || (mine === 'ADMIN' && theirs !== 'ADMIN'));
const roleChoices = (mine: Role) => (mine === 'OWNER' ? ['ADMIN', 'MEMBER', 'VIEWER'] : ['MEMBER', 'VIEWER']) as Role[];
const menu = [{ text: 'Overview', Icon: LayoutDashboard }, { text: 'Members', Icon: Users }, { text: 'Invitations', Icon: Link2 }, { text: 'Activity', Icon: Activity }, { text: 'Settings', Icon: Settings }] as const;
const subtitles: Record<Page, string> = {
  Overview: 'Monitor workspace access and keep your team organized.',
  Members: 'See who has access and manage their workspace roles.',
  Invitations: 'Create, track and revoke workspace invitations.',
  Activity: 'Review recent changes to workspace access.',
  Settings: 'Manage the identity of this workspace.',
};

function Badge({ role }: { role: Role }) {
  return <span className={`badge role-${role.toLowerCase()}`}>{title(role)}</span>;
}
function Brand() {
  return <div className="brand"><span className="logo"><ShieldCheck size={21} /></span><span>Zuno<small>WORKSPACE ACCESS</small></span></div>;
}
function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="empty"><span className="empty-icon"><Building2 size={24} /></span><h3>{title}</h3><p>{children}</p></div>;
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [boot, setBoot] = useState(true);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspaceId, setWorkspaceId] = useState('');
  const [section, setSection] = useState<Page>('Overview');
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [filter, setFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Role>('MEMBER');
  const [inviteLink, setInviteLink] = useState('');
  const [inviteToken, setInviteToken] = useState(() => new URLSearchParams(location.hash.slice(1)).get('invite') ?? '');
  const [target, setTarget] = useState<Member | null>(null);
  const [signUp, setSignUp] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [version, reload] = useState(0);
  const current = workspaces.find(w => w.id === workspaceId);
  const base = '/workspaces/' + workspaceId;
  const isManager = staff(current?.role);
  const page = !isManager && (section === 'Invitations' || section === 'Activity') ? 'Overview' : section;

  function report(e: unknown) {
    if (e instanceof ApiError && e.status === 401 && !token) setUser(null);
    setError(e instanceof Error ? e.message : 'Something went wrong');
  }
  useEffect(() => {
    refresh().then(async ok => {
      if (ok) setUser((await api<{ user: User }>('/me')).user);
    }).catch(report).finally(() => setBoot(false));
    if (location.hash.startsWith('#invite=')) history.replaceState(null, '', location.pathname + location.search);
  }, []);

  async function loadWorkspaces(id?: string) {
    const { workspaces: list } = await api<{ workspaces: Workspace[] }>('/workspaces');
    setWorkspaces(list);
    setWorkspaceId(previous => id ?? (list.some(w => w.id === previous) ? previous : list[0]?.id ?? ''));
    reload(x => x + 1);
  }
  useEffect(() => {
    if (user) loadWorkspaces().catch(report);
    else { setWorkspaces([]); setWorkspaceId(''); }
  }, [user]);
  useEffect(() => {
    let active = true;
    setMembers([]); setInvites([]); setEvents([]);
    if (!workspaceId || !user) { setLoading(false); return; }
    setLoading(true);
    Promise.all([
      api<{ members: Member[] }>(base + '/members'),
      isManager ? api<{ invitations: Invite[] }>(base + '/invitations') : Promise.resolve({ invitations: [] }),
      isManager ? api<{ events: Event[] }>(base + '/activity') : Promise.resolve({ events: [] }),
    ]).then(([m, i, a]) => {
      if (active) { setMembers(m.members); setInvites(i.invitations); setEvents(a.events); }
    }).catch(e => { if (active) report(e); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [workspaceId, user, isManager, version]);
  useEffect(() => {
    if (!dialog) return;
    const el = document.querySelector<HTMLDialogElement>('#action-dialog');
    el?.showModal();
    return () => { if (el?.open) el.close(); };
  }, [dialog]);

  async function perform(action: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (e) { report(e); } finally { setBusy(false); }
  }
  function submitAuth(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = Object.fromEntries(new FormData(e.currentTarget));
    void perform(async () => {
      if (signUp) await api('/signup', 'POST', input);
      token = (await api<{ accessToken: string }>('/login', 'POST', input)).accessToken;
      setUser((await api<{ user: User }>('/me')).user);
      setSection('Overview');
    });
  }
  function open(kind: Dialog) { setError(''); setNotice(''); setDialog(kind); }
  const rows = members.filter(m => m.user?.email.toLowerCase().includes(filter.toLowerCase().trim()) && (!roleFilter || m.role === roleFilter));
  const pending = invites.filter(i => !i.acceptedAt && !i.revokedAt && new Date(i.expiresAt).getTime() > Date.now());

  if (boot) return <main className="boot"><Brand /><p>Loading your workspace…</p></main>;
  if (!user) return <main className="entry">
    <section className="entry-story">
      <Brand />
      <div><div className="overline">ACCESS OPERATIONS</div><h1>The right people.<br />The right access.</h1><p>One place to manage team membership, workspace roles, and the changes that matter.</p></div>
      <small>ZUNO / WORKSPACE ADMINISTRATION</small>
    </section>
    <section className="entry-form">
      <div><div className="overline">{inviteToken ? 'WORKSPACE INVITATION' : 'WORKSPACE PORTAL'}</div>
        <h2>{signUp ? 'Create an account' : 'Welcome back'}</h2>
        <p>{inviteToken ? 'Use the email address that received the invitation.' : 'Sign in to manage access to your workspaces.'}</p>
        {error && <div role="alert" className="message error">{error}</div>}
        <form onSubmit={submitAuth} className="form">
          <label>Work email<input name="email" type="email" autoComplete="email" placeholder="you@company.com" required /></label>
          <label>Password<input name="password" type="password" autoComplete={signUp ? 'new-password' : 'current-password'} minLength={signUp ? 8 : 1} required /></label>
          <button className="primary" disabled={busy}>{busy ? 'Please wait…' : signUp ? 'Create account' : 'Sign in'} <ArrowUpRight size={16} /></button>
        </form>
        <p>{signUp ? 'Already have an account?' : 'New to Zuno?'} <button className="text-button" onClick={() => { setSignUp(!signUp); setError(''); }}>{signUp ? 'Sign in' : 'Create an account'}</button></p>
      </div>
    </section>
  </main>;

  return <div className="shell">
    <aside className={mobileOpen ? 'sidebar open' : 'sidebar'} aria-label="Workspace navigation">
      <Brand />
      <div className="switcher"><span className="workspace-icon"><Building2 size={17} /></span><div><small>WORKSPACE</small>
        <select aria-label="Switch workspace" value={workspaceId} onChange={e => { setWorkspaceId(e.target.value); setSection('Overview'); setFilter(''); setRoleFilter(''); setError(''); }}>
          {!workspaces.length && <option value="">No workspaces</option>}
          {workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select></div><ChevronDown size={14} /></div>
      <div className="nav-label">WORKSPACE</div>
      <nav>{menu.filter(m => isManager || !['Invitations', 'Activity'].includes(m.text)).map(({ Icon, text }) =>
        <button key={text} aria-current={text === page ? 'page' : undefined} className={text === page ? 'selected' : ''} onClick={() => { setSection(text); setMobileOpen(false); setError(''); setNotice(''); }}>
          <Icon size={18} />{text}
        </button>)}</nav>
      <button className="new-space" onClick={() => { setName(''); open('workspace'); setMobileOpen(false); }}><Plus size={17} />New workspace</button>
      <div className="sidebar-bottom"><div className="identity"><span className="avatar">{initials(user.email)}</span><span title={user.email}>{user.email}<small>Signed in</small></span></div>
        <button className="icon-button" aria-label="Sign out" title="Sign out" disabled={busy} onClick={() => void perform(async () => {
          ++sessionGeneration; if (refreshing) await refreshing.catch(() => false);
          await api('/logout', 'POST', undefined, false); token = ''; setUser(null); setDialog(null);
        })}><DoorOpen size={18} /></button></div>
    </aside>
    <main className="main">
      <header className="topbar"><button className="icon-button mobile-menu" aria-label="Toggle navigation" onClick={() => setMobileOpen(!mobileOpen)}><Menu size={20} /></button><span>{current?.name ?? 'Workspace'} <b>/</b> <strong>{page}</strong></span>
        {current && <Badge role={current.role} />}</header>
      <div className="content">
        <div className="heading"><div><div className="overline"><span className="dot" /> WORKSPACE CONTROL</div><h1>{page === 'Overview' ? 'Workspace overview' : page}</h1><p>{subtitles[page]}</p></div>
          {isManager && ['Overview', 'Members', 'Invitations'].includes(page) && <button className="primary" onClick={() => { setEmail(''); setInviteRole('MEMBER'); open('invite'); }}><UserRoundPlus size={17} />Invite member</button>}</div>
        {error && !dialog && <div role="alert" className="message error">{error}</div>}
        {notice && <div role="status" className="message success"><Check size={16} />{notice}</div>}
        {inviteToken && <div className="panel invite-banner"><div><strong>You have a workspace invitation</strong><p>Accept the invitation with your current account.</p></div><button className="secondary" onClick={() => setInviteToken('')}>Dismiss</button><button className="primary" disabled={busy} onClick={() => void perform(async () => {
          const result = await api<{ workspaceId: string }>('/invitations/accept', 'POST', { token: inviteToken });
          setInviteToken(''); await loadWorkspaces(result.workspaceId); setSection('Members'); setNotice('Invitation accepted.');
        })}>Accept invitation</button></div>}
        {!current ? <section className="panel"><Empty title="Create your first workspace">Workspaces bring members, permissions and activity together.</Empty><div className="empty-action"><button className="primary" onClick={() => { setName(''); open('workspace'); }}><Plus size={17} />Create workspace</button></div></section> : <>
          {page === 'Overview' && <>
            <div className="metric-grid">
              <div className="metric"><span><Users size={17} /> Team members</span><strong>{current.memberCount}</strong><small>People with workspace access</small></div>
              <div className="metric"><span><ShieldCheck size={17} /> Your role</span><strong>{title(current.role)}</strong><small>Scope: {current.name}</small></div>
              <div className="metric"><span><Link2 size={17} /> Pending invitations</span><strong>{isManager && !loading ? pending.length : '—'}</strong><small>{isManager ? 'Awaiting acceptance' : 'Visible to workspace managers'}</small></div>
            </div>
            <div className="overview-grid">
              <section className="panel"><div className="panel-head"><div><h2>Team directory</h2><p>People in this workspace</p></div><button className="secondary" onClick={() => setSection('Members')}>View members <ArrowUpRight size={15} /></button></div>
                {!members.length ? <Empty title={loading ? 'Loading members…' : 'No members to display'}>Team members appear here.</Empty> : <ul className="directory">{members.slice(0, 5).map(m => <li key={m.membershipId}><span className="avatar">{initials(m.user.email)}</span><span>{m.user.email}</span><Badge role={m.role} /></li>)}</ul>}
              </section>
              <section className="panel guidance"><span className="empty-icon"><CircleHelp size={22} /></span><h2>Workspace roles</h2><p>Roles apply only to the current workspace. An admin here may be a viewer somewhere else.</p><dl><dt>Owner / Admin</dt><dd>Manage the workspace and eligible members.</dd><dt>Member / Viewer</dt><dd>View workspace details and the team directory.</dd></dl></section>
            </div>
          </>}
          {page === 'Members' && <section className="panel">
            <div className="panel-head filters"><label><Search size={17} /><input aria-label="Search members" placeholder="Search by email…" value={filter} onChange={e => setFilter(e.target.value)} /></label>
              <select aria-label="Filter by role" value={roleFilter} onChange={e => setRoleFilter(e.target.value)}><option value="">All roles</option>{['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'].map(r => <option key={r} value={r}>{title(r)}</option>)}</select></div>
            {!rows.length ? <Empty title={loading ? 'Loading members…' : 'No matching members'}>Try another email or role filter.</Empty> : <div className="table-scroll"><table><thead><tr><th>Member</th><th>Role <ArrowDown size={12} /></th><th>Joined</th>{isManager && <th>Actions</th>}</tr></thead><tbody>
              {rows.map(m => <tr key={m.membershipId}><td><span className="person"><span className="avatar">{initials(m.user.email)}</span>{m.user.email}{m.user.id === user.id && <small>You</small>}</span></td>
                <td><Badge role={m.role} /></td><td>{date(m.joinedAt)}</td>{isManager && <td>{m.user.id !== user.id && canEdit(current.role, m.role) ? <div className="row-actions">
                  <select disabled={busy} aria-label={`Role for ${m.user.email}`} value={m.role} onChange={e => { const role = e.target.value; void perform(async () => {
                    await api(base + '/members/' + m.membershipId, 'PATCH', { role }); reload(x => x + 1); setNotice('Role updated.');
                  }); }}>{roleChoices(current.role).map(r => <option value={r} key={r}>{title(r)}</option>)}</select>
                  <button className="text-button danger" onClick={() => { setTarget(m); open('remove'); }}>Remove</button></div> : '—'}</td>}</tr>)}
            </tbody></table></div>}
          </section>}
          {page === 'Invitations' && <section className="panel">
            <div className="panel-head"><div><h2>Invitation history</h2><p>Latest 100 invitations. Links expire after 48 hours and can be used once.</p></div></div>
            {!invites.length ? <Empty title={loading ? 'Loading invitations…' : 'No invitations yet'}>Invite a teammate to get started.</Empty> : <div className="table-scroll"><table><thead><tr><th>Email</th><th>Role</th><th>Status</th><th>Expires</th><th>Actions</th></tr></thead><tbody>
              {invites.map(i => <tr key={i.id}><td>{i.email}</td><td><Badge role={i.role} /></td><td>{i.acceptedAt ? 'Accepted' : i.revokedAt ? 'Revoked' : pending.includes(i) ? 'Pending' : 'Expired'}</td><td>{date(i.expiresAt)}</td><td>{pending.includes(i) && canEdit(current.role, i.role) && <button disabled={busy} className="text-button danger" onClick={() => void perform(async () => {
                await api(base + '/invitations/' + i.id, 'DELETE'); reload(x => x + 1); setNotice('Invitation revoked.');
              })}>Revoke</button>}</td></tr>)}</tbody></table></div>}
          </section>}
          {page === 'Activity' && <section className="panel"><div className="panel-head"><div><h2>Access activity</h2><p>Latest 100 changes to your workspace, members and invitations.</p></div></div>
            {!events.length ? <Empty title={loading ? 'Loading activity…' : 'No activity yet'}>Membership and invitation changes appear here.</Empty> : <ul className="activity">{events.map(e => <li key={e.id}><span className="empty-icon"><Activity size={16} /></span><div><strong>{labels[e.action] ?? e.action}</strong><p>{e.actorEmail} · {e.target}</p></div><small>{date(e.createdAt)}</small></li>)}</ul>}
          </section>}
          {page === 'Settings' && <section className="panel"><div className="panel-head"><div><h2>Workspace details</h2><p>Update the workspace display name.</p></div></div>
            <form key={workspaceId} className="form settings" onSubmit={e => {
              e.preventDefault(); const data = new FormData(e.currentTarget);
              void perform(async () => { await api(base, 'PATCH', { name: data.get('name') }); await loadWorkspaces(); setNotice('Settings saved.'); });
            }}><label>Workspace name<input name="name" required minLength={2} maxLength={80} defaultValue={current.name} disabled={!isManager} /></label>
            <label>Workspace slug<input readOnly value={current.slug} /></label>{isManager && <button className="primary" disabled={busy}>Save changes</button>}</form>
          </section>}
        </>}
      </div>
    </main>
    {dialog && <dialog id="action-dialog" aria-labelledby="dialog-title" onCancel={e => { e.preventDefault(); if (!busy) setDialog(null); }}>
      <div className="dialog-head"><h2 id="dialog-title">{{ workspace: 'Create workspace', invite: 'Invite a member', link: 'Invitation ready', remove: 'Remove member?' }[dialog]}</h2><button className="icon-button" disabled={busy} onClick={() => setDialog(null)} aria-label="Close dialog"><X size={19} /></button></div>
      {error && <div role="alert" className="message error">{error}</div>}
      {dialog === 'workspace' && <form className="form" onSubmit={e => { e.preventDefault(); void perform(async () => {
        const result = await api<{ workspace: Workspace }>('/workspaces', 'POST', { name });
        await loadWorkspaces(result.workspace.id); setSection('Overview'); setDialog(null); setNotice('Workspace created.');
      }); }}><label>Workspace name<input autoFocus required minLength={2} maxLength={80} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Northstar Operations" /></label><button className="primary" disabled={busy}>Create workspace</button></form>}
      {dialog === 'invite' && <form className="form" onSubmit={e => { e.preventDefault(); void perform(async () => {
        const result = await api<{ token: string }>(base + '/invitations', 'POST', { email, role: inviteRole });
        setInviteLink(location.origin + '/#invite=' + encodeURIComponent(result.token)); setDialog('link'); reload(x => x + 1);
      }); }}><label>Work email<input autoFocus required type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="colleague@company.com" /></label>
        <label>Role<select value={inviteRole} onChange={e => setInviteRole(e.target.value as Role)}>{roleChoices(current!.role).map(r => <option key={r} value={r}>{title(r)}</option>)}</select></label><button className="primary" disabled={busy}>Create invitation link</button></form>}
      {dialog === 'link' && <div className="form"><p>Share this link privately with the invited person. It won't be shown again.</p><input aria-label="Invitation link" readOnly value={inviteLink} onFocus={e => e.target.select()} /><button className="primary" onClick={() => void perform(async () => { await navigator.clipboard.writeText(inviteLink); setInviteLink(''); setDialog(null); setNotice('Invitation link copied.'); })}><Link2 size={16} />Copy link</button></div>}
      {dialog === 'remove' && <div className="form"><p>{target?.user.email} will lose access to this workspace.</p><button className="destructive" disabled={busy} onClick={() => void perform(async () => {
        await api(base + '/members/' + target!.membershipId, 'DELETE'); await loadWorkspaces(); setDialog(null); setNotice('Member removed.');
      })}>Remove member</button></div>}
    </dialog>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
