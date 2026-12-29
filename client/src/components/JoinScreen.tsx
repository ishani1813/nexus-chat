import { useState } from "react";
import { ROOM_META } from "../utils/helpers";
import { register, login, saveSession } from "../utils/api";
import type { ConnState, RoomId } from "../types";
import type { AuthResult } from "../utils/api";

interface JoinScreenProps {
  rooms: RoomId[];
  onJoin: (auth: AuthResult, room: RoomId) => void;
  connState: ConnState;
}

export function JoinScreen({ rooms, onJoin, connState }: JoinScreenProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [room, setRoom] = useState<RoomId>("general");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const ready = connState === "connected";

  const handleSubmit = async () => {
    if (!ready) { setError("The server is not connected yet. Please wait."); return; }
    if (!username.trim() || !password) { setError("Enter your username and password."); return; }
    setError("");
    setSubmitting(true);
    try {
      const auth = mode === "login"
        ? await login(username.trim(), password)
        : await register(username.trim(), password);
      saveSession(auth);
      onJoin(auth, room);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="nc-auth-page">
      <section className="nc-auth-story">
        <div className="nc-brand">
          <div className="nc-brand-mark">N</div>
          <div><div className="nc-brand-name">NEXUS</div><div className="nc-brand-caption">Real-time communication</div></div>
        </div>
        <div>
          <div className="nc-auth-kicker">A better space to connect</div>
          <h2 className="nc-auth-headline" style={{marginTop:18}}>Conversations<br/>that move <span>with you.</span></h2>
          <p className="nc-auth-copy">A focused space for teams, ideas and the moments in between. Join a channel and pick up the conversation in real time.</p>
          <div className="nc-auth-feature-list">
            <span className="nc-auth-feature">✦ Live messaging</span>
            <span className="nc-auth-feature">↗ Fast delivery</span>
            <span className="nc-auth-feature">◉ Presence updates</span>
          </div>
        </div>
        <div className="nc-auth-story-foot">NEXUS CHAT &nbsp;·&nbsp; BUILT FOR THE MOMENT</div>
      </section>

      <section className="nc-auth-form-side">
        <div className="nc-auth-card">
          <div className="nc-auth-kicker" style={{marginBottom:12}}>YOUR WORKSPACE AWAITS</div>
          <h1>{mode === "login" ? "Welcome back." : "Create your space."}</h1>
          <p className="nc-auth-intro">{mode === "login" ? "Sign in to reconnect with your conversations." : "Create an account and join the conversation."}</p>

          <div className="nc-auth-tabs">
            <button className={mode === "login" ? "nc-auth-tab active" : "nc-auth-tab"} onClick={() => {setMode("login");setError("");}}>Sign in</button>
            <button className={mode === "register" ? "nc-auth-tab active" : "nc-auth-tab"} onClick={() => {setMode("register");setError("");}}>Create account</button>
          </div>

          <div className="nc-field">
            <label htmlFor="nexus-username">Username</label>
            <input id="nexus-username" type="text" value={username} onChange={e => {setUsername(e.target.value);setError("");}} onKeyDown={e => e.key === "Enter" && handleSubmit()} placeholder="Enter your username" maxLength={20} autoFocus autoComplete="username" />
          </div>
          <div className="nc-field">
            <label htmlFor="nexus-password">Password</label>
            <input id="nexus-password" type="password" value={password} onChange={e => {setPassword(e.target.value);setError("");}} onKeyDown={e => e.key === "Enter" && handleSubmit()} placeholder="Enter your password" autoComplete={mode === "login" ? "current-password" : "new-password"} />
          </div>

          <div className="nc-field" style={{marginTop:23}}>
            <label>Start in a channel</label>
            <div className="nc-room-picker">
              {rooms.map(r => {
                const meta = ROOM_META[r] || {icon:"◈",desc:""};
                return <button key={r} type="button" onClick={() => setRoom(r)} className={room === r ? "nc-room-option active" : "nc-room-option"}>
                  <span className="nc-room-option-icon">{meta.icon}</span>
                  <span><strong>#{r}</strong><small>{meta.desc}</small></span>
                </button>;
              })}
            </div>
          </div>

          {error && <p className="nc-auth-error" role="alert">{error}</p>}
          <button className="nc-primary-btn" onClick={handleSubmit} disabled={!ready || submitting}>
            {!ready ? "Connecting to workspace…" : submitting ? "Please wait…" : mode === "login" ? "Sign in to Nexus  →" : "Create account  →"}
          </button>
          <div className="nc-auth-status">
            <span className="nc-status-dot" style={{background:ready ? "var(--success)" : "#e5ad61"}}/>
            {ready ? "Secure connection established" : `Server ${connState}…`}
          </div>
        </div>
      </section>
    </main>
  );
}
