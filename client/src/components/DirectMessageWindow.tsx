import { useEffect, useRef, useState } from "react";
import type { ConnState, DirectMessage } from "../types";
import { Avatar } from "./Avatar";
import EmojiPicker from "emoji-picker-react";

interface Props { user:{id:string;username:string}; messages:DirectMessage[]; myId:string|null; connState:ConnState; onSend:(content:string,replyToId?:string|null)=>void; onReact:(messageId:string,emoji:string)=>void; onEdit:(messageId:string,content:string)=>void; onBackToRoom:()=>void; theme:"dark"|"light"; onToggleTheme:()=>void; }
export function DirectMessageWindow({user,messages,myId,connState,onSend,onReact,onEdit,onBackToRoom,theme,onToggleTheme}:Props){
  const [input,setInput]=useState("");
  const [now,setNow]=useState(Date.now());
  const [showEmojiPicker,setShowEmojiPicker]=useState(false);
  const [replyingTo,setReplyingTo]=useState<DirectMessage|null>(null);
  const bottom=useRef<HTMLDivElement>(null);
  useEffect(()=>{bottom.current?.scrollIntoView({behavior:"smooth"});},[messages]);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return ()=>clearInterval(timer);},[]);
  const send=()=>{const value=input.trim();if(!value||connState!=="connected")return;onSend(value,replyingTo?.id??null);setInput("");setReplyingTo(null);setShowEmojiPicker(false);};
  return <section className="nc-chat-panel">
    <header className="nc-chat-header">
      <button className="nc-header-action" onClick={onBackToRoom} aria-label="Back to channels">←</button>
      <Avatar username={user.username} size={34}/>
      <div style={{minWidth:0}}><div className="nc-chat-title">{user.username}</div><div className="nc-chat-subtitle">Private conversation</div></div>
      <div className="nc-header-spacer"/><button type="button" className="nc-theme-toggle" onClick={onToggleTheme} aria-label={theme==="dark"?"Switch to day theme":"Switch to night theme"} title={theme==="dark"?"Day theme":"Night theme"}><span aria-hidden="true">{theme==="dark"?"☀️":"🌙"}</span><span className="nc-theme-label">{theme==="dark"?"Day":"Night"}</span></button><div className="nc-live-pill"><span className="nc-status-dot"/>{connState==="connected"?"LIVE":connState.toUpperCase()}</div>
    </header>
    <div className="nc-messages">
      {!messages.length?<div className="nc-empty"><div className="nc-empty-icon">✉</div><h3>Say hello to {user.username}.</h3><p>This conversation is private between you two.</p></div>:messages.map(m=>{
        const mine=m.senderId===myId;
        return <div key={m.id} className={mine?"nc-message mine":"nc-message"}><div className="nc-message-avatar">{!mine&&<Avatar username={m.senderUsername} size={32}/>}</div><div className="nc-message-body"><div className="nc-message-meta"><span className="nc-message-author">{mine?"You":m.senderUsername}</span><span className="nc-message-time">{new Date(m.timestamp).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})}</span>{mine&&<span title={m.read?"Read":m.delivered?"Delivered":"Sent"} aria-label={m.read?"Read":m.delivered?"Delivered":"Sent"} style={{fontSize:12,letterSpacing:-2,color:m.read?"#22c55e":"#999",marginLeft:3}}>{m.read?"✓✓":m.delivered?"✓✓":"✓"}</span>}</div><div className="nc-message-bubble">{m.replyToId&&<div role="note" style={{borderLeft:"3px solid var(--accent,#a98dff)",padding:"5px 8px",marginBottom:7,borderRadius:"0 6px 6px 0",background:"rgba(121,85,245,.12)",fontSize:12}}><strong>{m.replyToUsername||"Reply"}</strong><div style={{opacity:.8,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{m.replyToContent||"Original message"}</div></div>}{m.content}</div>{m.edited&&<span style={{fontSize:11,opacity:.65}}>(edited)</span>}<div className="nc-reaction-row">{Object.entries((m.reactions??[]).reduce<Record<string,{count:number;mine:boolean}>>((acc,r)=>{const item=acc[r.emoji]??{count:0,mine:false};item.count++;if(r.userId===myId)item.mine=true;acc[r.emoji]=item;return acc;},{})).map(([emoji,data])=><button key={emoji} type="button" className={"nc-reaction-chip"+(data.mine?" active":"")} onClick={()=>onReact(m.id,emoji)} title="Toggle reaction">{emoji} <span>{data.count}</span></button>)}<span className="nc-reaction-picker">{["👍","❤️","😂","🎉","😮","😢"].map(emoji=><button key={emoji} type="button" onClick={()=>onReact(m.id,emoji)} aria-label={"React "+emoji} title={"React "+emoji}>{emoji}</button>)}</span></div><div style={{display:"flex",gap:8}}><button type="button" className="nc-reply-action" onClick={()=>setReplyingTo(m)} aria-label={"Reply to "+m.senderUsername}>↶ Reply</button>{mine&&now-new Date(m.timestamp).getTime()<10*60*1000 && now>=new Date(m.timestamp).getTime()&&<button type="button" className="nc-reply-action" onClick={()=>{const value=window.prompt("Edit your message:",m.content);if(value!==null&&value.trim()&&value.trim()!==m.content)onEdit(m.id,value.trim());}} aria-label="Edit message">✎ Edit</button>}</div></div></div>;
      })}<div ref={bottom}/>
    </div>
    <div className="nc-composer-wrap" style={{position:"relative"}}>{replyingTo&&<div style={{display:"flex",alignItems:"center",gap:10,padding:"8px 12px",marginBottom:8,borderLeft:"3px solid var(--accent,#a98dff)",borderRadius:8,background:"var(--panel,rgba(121,85,245,.1))"}}><div style={{minWidth:0,flex:1,fontSize:12}}><strong>Replying to {replyingTo.senderUsername}</strong><div style={{opacity:.75,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{replyingTo.content}</div></div><button type="button" onClick={()=>setReplyingTo(null)} aria-label="Cancel reply" style={{border:0,background:"transparent",color:"var(--text,#fff)",cursor:"pointer",fontSize:18}}>×</button></div>}{showEmojiPicker&&<div style={{position:"absolute",bottom:58,left:12,zIndex:30}}><EmojiPicker onEmojiClick={emoji=>setInput(value=>value+emoji.emoji)} height={360} width={320} previewConfig={{showPreview:false}} /></div>}<div className="nc-composer">
      <button type="button" className="nc-header-action" onClick={()=>setShowEmojiPicker(v=>!v)} aria-label="Open emoji picker" title="Emoji">😊</button><textarea value={input} onChange={e=>setInput(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send();}}} placeholder={connState==="connected"?`Message ${user.username}…`:"Reconnecting…"} disabled={connState!=="connected"} rows={1} aria-label="Direct message"/>
      <button className="nc-send" onClick={send} disabled={!input.trim()||connState!=="connected"} aria-label="Send direct message">➤</button>
    </div><div className="nc-composer-hint">↵ Enter to send · Shift + Enter for a new line</div></div>
  </section>;
}