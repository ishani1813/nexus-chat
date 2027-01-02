import { useState } from "react";
import { Avatar } from "./Avatar";
import { ROOM_META, formatUptime } from "../utils/helpers";
import type { ConnState, GroupInvitation, GroupMentionNotification, GroupSummary, Metrics, RoomId, UserProfile, UserSummary } from "../types";

interface SidebarProps {
  rooms: RoomId[];
  currentRoom: RoomId;
  onRoomSwitch: (room: RoomId) => void;
  users: UserSummary[];
  profile: UserProfile | null;
  onEditProfile: () => void;
  onViewProfile: (userId:string) => void;
  metrics: Metrics | null;
  connState: ConnState;
  rtt: number | null;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
  onLogout: () => void;
  currentUserId: string | null;
  dmUsers: Array<{id:string;username:string;avatarDataUrl?:string}>;
  blockedUsers: Array<{id:string;username:string;avatarDataUrl?:string}>;
  onUnblockUser:(userId:string)=>void;
  activeDmId: string | null;
  onOpenDm: (user:{id:string;username:string;avatarDataUrl?:string})=>void;
  groups: GroupSummary[]; unreadCounts: Record<string,number>; mutedConversations:string[]; onMuteConversation:(scope:"dm"|"group",scopeId:string)=>void; archivedConversations:string[]; onArchiveConversation:(scope:"dm"|"group",scopeId:string)=>void; onDeleteDm:(userId:string)=>void; invitations: GroupInvitation[]; mentionNotifications:GroupMentionNotification[]; onOpenMentionNotification:(notification:GroupMentionNotification)=>void; onRespondInvitation:(invitation:GroupInvitation,accept:boolean)=>void; activeGroupId: string|null; onOpenGroup:(group:GroupSummary)=>void; onCreateGroup:()=>void;
}

export function Sidebar({rooms,currentRoom,onRoomSwitch,users,metrics,connState,rtt,onMobileClose,onLogout,currentUserId,dmUsers,blockedUsers,onUnblockUser,activeDmId,onOpenDm,groups,unreadCounts,invitations,mentionNotifications,onOpenMentionNotification,onRespondInvitation,activeGroupId,onOpenGroup,onCreateGroup,profile,onEditProfile,onViewProfile,mutedConversations,onMuteConversation,archivedConversations,onArchiveConversation,onDeleteDm}: SidebarProps) {
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const connected = connState === "connected";
  const content = (
    <aside className="nc-sidebar">
      <div className="nc-brand">
        <div className="nc-brand-mark">N</div>
        <div><div className="nc-brand-name">NEXUS</div><div className="nc-brand-caption">Your conversations</div></div>
        {onMobileClose && <button className="nc-header-action" style={{marginLeft:"auto"}} onClick={onMobileClose} aria-label="Close navigation">×</button>}
      </div>

      <div style={{display:"flex",alignItems:"center",gap:10,margin:"4px 10px 12px",padding:"11px",border:"1px solid var(--border)",borderRadius:13,background:"var(--surface-raised,rgba(255,255,255,.025))"}}><Avatar username={profile?.displayName||profile?.username||"You"} size={38} avatarDataUrl={profile?.avatarDataUrl}/><div style={{minWidth:0,flex:1}}><div style={{fontSize:12,fontWeight:800,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{profile?.displayName||profile?.username||"Your profile"}</div><div style={{fontSize:10,color:"var(--muted)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{profile?.status||"Set a status"}</div></div><button type="button" onClick={onEditProfile} title="Edit profile" aria-label="Edit profile" className="nc-header-action">✎</button></div>
      <div className="nc-side-scroll">
        <div className="nc-section-label">Workspace · Channels</div>
        {rooms.map(room => {
          const meta = ROOM_META[room] || {icon:"◈",desc:""};
          const active = room === currentRoom;
          return <button key={room} className={active ? "nc-channel active" : "nc-channel"} onClick={() => {onRoomSwitch(room);onMobileClose?.();}}>
            <span className="nc-channel-icon">{meta.icon}</span>
            <span><span className="nc-channel-name">#{room}</span><span className="nc-channel-desc" style={{display:"block"}}>{meta.desc}</span></span>
            {(unreadCounts[`room:${room}`]||0)>0 ? <span style={{marginLeft:"auto",minWidth:19,height:19,padding:"0 5px",borderRadius:12,background:"var(--accent)",color:"#fff",fontSize:10,fontWeight:800,display:"grid",placeItems:"center"}}>{unreadCounts[`room:${room}`]}</span> : active && <span style={{marginLeft:"auto",width:5,height:5,borderRadius:"50%",background:"var(--accent)"}}/>}
          </button>;
        })}

        <div className="nc-section-label" style={{marginTop:18}}>Direct messages <span style={{float:"right",color:"var(--muted)"}}>{dmUsers.filter(u=>!archivedConversations.includes("dm:"+u.id)).length}</span></div>
        {dmUsers.filter(u=>!archivedConversations.includes("dm:"+u.id)).length ? dmUsers.filter(u=>!archivedConversations.includes("dm:"+u.id)).map(u=><button key={u.id} className={activeDmId===u.id?"nc-channel active":"nc-channel"} onClick={()=>{onOpenDm(u);onMobileClose?.();}} onContextMenu={e=>{e.preventDefault();onMuteConversation("dm",u.id);}} title="Right-click to mute or unmute" style={{width:"100%",textAlign:"left"}}>
          <button type="button" onClick={e=>{e.stopPropagation();onViewProfile(u.id);}} style={{display:"flex",alignItems:"center",gap:7,border:0,background:"transparent",color:"inherit",cursor:"pointer",padding:0}} title="View profile"><Avatar username={u.username} size={27} avatarDataUrl={u.avatarDataUrl}/><span className="nc-channel-name">{u.username}</span></button>{mutedConversations.includes(`dm:${u.id}`)?<span title="Muted" style={{marginLeft:"auto"}}>🔕</span>:(unreadCounts[`dm:${u.id}`]||0)>0&&<span style={{marginLeft:"auto",minWidth:19,height:19,padding:"0 5px",borderRadius:12,background:"var(--accent)",color:"#fff",fontSize:10,fontWeight:800,display:"grid",placeItems:"center"}}>{unreadCounts[`dm:${u.id}`]}</span>}<button type="button" onClick={e=>{e.stopPropagation();onArchiveConversation("dm",u.id);}} title="Archive conversation" aria-label={"Archive "+u.username} style={{border:0,background:"transparent",color:"var(--muted)",cursor:"pointer",padding:"3px 5px"}}>▣</button><button type="button" onClick={e=>{e.stopPropagation();if(window.confirm("Delete this conversation from your list? The other person keeps their messages. New messages can bring it back."))onDeleteDm(u.id);}} title="Delete conversation" aria-label={"Delete conversation with "+u.username} style={{border:0,background:"transparent",color:"var(--muted)",cursor:"pointer",padding:"3px 5px"}}>🗑</button>
        </button>) : <div style={{padding:"7px 10px",color:"var(--subtle)",fontSize:11}}>No other accounts yet.</div>}
        {blockedUsers.length>0&&<><div className="nc-section-label" style={{marginTop:14}}>Blocked users <span style={{float:"right",color:"var(--muted)"}}>{blockedUsers.length}</span></div>{blockedUsers.map(u=><div key={u.id} style={{display:"flex",alignItems:"center",gap:7,padding:"6px 10px"}}><Avatar username={u.username} size={25} avatarDataUrl={u.avatarDataUrl}/><span style={{flex:1,minWidth:0,overflow:"hidden",textOverflow:"ellipsis",fontSize:11}}>{u.username}</span><button type="button" onClick={()=>onUnblockUser(u.id)} style={{border:"1px solid var(--border)",borderRadius:7,padding:"4px 7px",background:"transparent",color:"var(--accent)",cursor:"pointer",fontSize:10}}>Unblock</button></div>)}</>}
        {invitations.length>0&&<><div className="nc-section-label" style={{marginTop:18}}>Group invitations <span style={{float:"right",color:"var(--accent)"}}>{invitations.length}</span></div>{invitations.map(invitation=><div key={invitation.id} style={{margin:"7px 8px",padding:10,border:"1px solid var(--border)",borderRadius:10,background:"var(--panel)"}}><div style={{fontSize:12,fontWeight:700,marginBottom:4}}>{invitation.groupName}</div><div style={{fontSize:11,color:"var(--muted)",marginBottom:9}}>Invited by {invitation.inviterUsername}</div><div style={{display:"flex",gap:7}}><button onClick={()=>onRespondInvitation(invitation,true)} style={{flex:1,padding:"6px 8px",border:0,borderRadius:7,background:"var(--accent)",color:"#fff",cursor:"pointer",fontSize:11}}>Accept</button><button onClick={()=>onRespondInvitation(invitation,false)} style={{flex:1,padding:"6px 8px",border:"1px solid var(--border)",borderRadius:7,background:"transparent",color:"var(--text)",cursor:"pointer",fontSize:11}}>Decline</button></div></div>)}</>}
        {mentionNotifications.some(n=>!n.read)&&<><div className="nc-section-label" style={{marginTop:18}}>Mentions <span style={{float:"right",color:"var(--accent)"}}>{mentionNotifications.filter(n=>!n.read).length}</span></div>{mentionNotifications.filter(n=>!n.read).slice(0,8).map(notification=><button key={notification.id} type="button" onClick={()=>{onOpenMentionNotification(notification);onMobileClose?.();}} style={{display:"block",width:"calc(100% - 16px)",margin:"5px 8px",padding:"9px 10px",textAlign:"left",borderRadius:9,border:"1px solid var(--border)",background:notification.read?"var(--panel)":"rgba(121,85,245,.13)",color:"var(--text)",cursor:"pointer"}}><span style={{display:"block",fontSize:11,fontWeight:800,color:"var(--accent)"}}>You were mentioned · {notification.groupName}</span><span style={{display:"block",fontSize:12,marginTop:3}}>{notification.senderUsername}: {notification.content}</span><span style={{display:"block",fontSize:10,opacity:.55,marginTop:4}}>{new Date(notification.createdAt).toLocaleString()}</span></button>)}</>}
        <div className="nc-section-label" style={{marginTop:18}}>Groups <button onClick={onCreateGroup} title="Create a private group" style={{float:"right",border:0,background:"transparent",color:"var(--accent)",cursor:"pointer",fontSize:16}}>＋</button><span style={{float:"right",color:"var(--muted)",marginRight:8}}>{groups.length}</span></div>
        {groups.filter(g=>!archivedConversations.includes("group:"+g.id)).length ? groups.filter(g=>!archivedConversations.includes("group:"+g.id)).map(g=><button key={g.id} className={activeGroupId===g.id?"nc-channel active":"nc-channel"} onClick={()=>{onOpenGroup(g);onMobileClose?.();}} onContextMenu={e=>{e.preventDefault();onMuteConversation("group",g.id);}} title="Right-click to mute or unmute" style={{width:"100%",textAlign:"left"}}><span className="nc-channel-icon">◎</span><span className="nc-channel-name">{g.name}</span>{mutedConversations.includes(`group:${g.id}`)?<span title="Muted" style={{marginLeft:"auto"}}>🔕</span>:(unreadCounts[`group:${g.id}`]||0)>0?<span style={{marginLeft:"auto",minWidth:19,height:19,padding:"0 5px",borderRadius:12,background:"var(--accent)",color:"#fff",fontSize:10,fontWeight:800,display:"grid",placeItems:"center"}}>{unreadCounts[`group:${g.id}`]}</span>:<span style={{marginLeft:"auto",fontSize:10,color:"var(--muted)"}}>{g.memberCount}</span>}<button type="button" onClick={e=>{e.stopPropagation();onArchiveConversation("group",g.id);}} title="Archive conversation" aria-label={"Archive "+g.name} style={{border:0,background:"transparent",color:"var(--muted)",cursor:"pointer",padding:"3px 5px"}}>▣</button></button>) : <div style={{padding:"7px 10px",color:"var(--subtle)",fontSize:11}}>No groups yet. Use ＋ to create one.</div>}
        {archivedConversations.length>0&&<><div className="nc-section-label" style={{marginTop:18}}>Archived <span style={{float:"right",color:"var(--muted)"}}>{archivedConversations.length}</span></div>{archivedConversations.map(key=>{const [scope,id]=key.split(":");const user=scope==="dm"?dmUsers.find(u=>u.id===id):undefined;const group=scope==="group"?groups.find(g=>g.id===id):undefined;if(!user&&!group)return null;return <div key={key} style={{display:"flex",alignItems:"center",gap:7,padding:"5px 8px"}}><button type="button" onClick={()=>{if(user)onOpenDm(user);else if(group)onOpenGroup(group);onMobileClose?.();}} style={{flex:1,minWidth:0,textAlign:"left",border:0,background:"transparent",color:"var(--text)",cursor:"pointer",fontSize:12,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{scope==="dm"?"◉ "+user?.username:"◎ "+group?.name}</button><button type="button" onClick={()=>onArchiveConversation(scope as "dm"|"group",id)} style={{border:"1px solid var(--border)",borderRadius:7,padding:"4px 7px",background:"transparent",color:"var(--accent)",cursor:"pointer",fontSize:10}}>Unarchive</button></div>;})}</>}
        <div className="nc-section-label" style={{marginTop:13}}>People <span style={{float:"right",color:"var(--muted)"}}>{users.length}</span></div>
        {users.length ? users.map(u => <div className="nc-online-row" key={u.id} style={{position:"relative",display:"flex",alignItems:"center",gap:8}}><button type="button" onClick={()=>onViewProfile(u.id)} style={{display:"flex",alignItems:"center",gap:8,flex:1,minWidth:0,border:0,padding:0,background:"transparent",color:"inherit",cursor:"pointer",textAlign:"left"}} title="View profile"><Avatar username={u.username} size={27} showDot avatarDataUrl={u.avatarDataUrl}/><span>{u.username}</span></button><button type="button" onClick={()=>{onOpenDm({id:u.id,username:u.username,avatarDataUrl:u.avatarDataUrl});onMobileClose?.();}} title={"Message "+u.username} aria-label={"Message "+u.username} style={{border:0,background:"transparent",color:"var(--accent)",cursor:"pointer",padding:"3px 6px"}}>✉</button>{u.id === currentUserId && <div style={{position:"relative"}}><button className="nc-header-action" onClick={() => setProfileMenuOpen(v => !v)} aria-label="Account menu" aria-expanded={profileMenuOpen} title="Account menu" style={{padding:"2px 8px",fontSize:18,lineHeight:1}}>⋮</button>{profileMenuOpen && <div style={{position:"absolute",right:0,top:"100%",zIndex:100,minWidth:120,padding:5,borderRadius:9,background:"var(--panel, #201d2c)",border:"1px solid var(--border, #393348)",boxShadow:"0 8px 24px rgba(0,0,0,.35)"}}><button onClick={() => {setProfileMenuOpen(false);onLogout();}} style={{width:"100%",padding:"9px 12px",textAlign:"left",border:0,borderRadius:6,background:"transparent",color:"var(--danger, #ff7777)",cursor:"pointer"}}>Log out</button></div>}</div>}</div>) : <div style={{padding:"7px 10px",color:"var(--subtle)",fontSize:11}}>No one else is here yet.</div>}
      </div>

      <div className="nc-side-footer">
        <div className="nc-connection"><span className="nc-status-dot" style={{background:connected?"var(--success)":connState==="disconnected"?"var(--danger)":"#e5ad61"}}/><span>Realtime connection</span><strong style={{color:connected?"var(--success)":"#e5ad61"}}>{connState}</strong></div>
        {rtt !== null && connected && <div style={{fontSize:10,color:"var(--subtle)",margin:"8px 3px 0"}}>Round-trip latency <span style={{float:"right",color:"#c8baff"}}>{rtt} ms</span></div>}
        {metrics && <div className="nc-mini-metrics">
          <div className="nc-mini-metric"><span>Online now</span><strong>{metrics.connectedUsers}</strong></div>
          <div className="nc-mini-metric"><span>Avg. latency</span><strong>{metrics.avgLatency}ms</strong></div>
          <div className="nc-mini-metric"><span>Messages / hr</span><strong>{metrics.msgsPerHour >= 1000 ? `${(metrics.msgsPerHour/1000).toFixed(1)}k` : metrics.msgsPerHour}</strong></div>
          <div className="nc-mini-metric"><span>Uptime</span><strong style={{fontSize:13}}>{formatUptime(metrics.uptimeSeconds)}</strong></div>
        </div>}
      </div>
    </aside>
  );

  return <>{content}{onMobileClose && <style>{`@media(max-width:680px){.nc-sidebar{width:280px;border-radius:0 20px 20px 0;}}`}</style>}</>;
}
