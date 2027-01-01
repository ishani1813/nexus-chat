import { useRef, useEffect, useState, useCallback } from "react";
import { MessageBubble } from "./MessageBubble";
import { ROOM_META } from "../utils/helpers";
import type { ChatMessage, ConnState, RoomId, TypingUser } from "../types";
import { DocumentAttachmentPicker, VideoAttachmentPicker, VoiceMessageRecorder, ImageAttachmentPicker, ImageAttachmentPreview, GifPicker, StickerPicker, messagePreview } from "./ImageAttachment";
import EmojiPicker from "emoji-picker-react";

function TypingIndicator({typingUsers}:{typingUsers:TypingUser[]}) {
  if (!typingUsers.length) return null;
  const label = typingUsers.length === 1 ? `${typingUsers[0].username} is typing…` : `${typingUsers.map(u=>u.username).join(", ")} are typing…`;
  return <div className="nc-typing"><span style={{color:"var(--accent)",marginRight:7}}>•••</span>{label}</div>;
}
interface ChatWindowProps {
  messages:ChatMessage[]; myId:string|null; currentRoom:RoomId; typingUsers:TypingUser[]; mentionUsers:Array<{id:string;username:string;avatarDataUrl?:string}>; userAvatars:Record<string,string>;
  onSend:(content:string,replyToId?:string|null)=>void; onEdit:(message:ChatMessage)=>void; onDeleteMessage:(message:ChatMessage,mode:"me"|"everyone")=>void; onPinMessage:(message:ChatMessage)=>void; onStarMessage:(message:ChatMessage)=>void; onForward:(message:ChatMessage)=>void; onTyping:(isTyping:boolean)=>void; onReaction:(messageId:string,emoji:string)=>void; connState:ConnState; onMenuOpen:()=>void; theme:"dark"|"light"; onToggleTheme:()=>void; onShowStarred:()=>void; onSearch:()=>void;
}
export function ChatWindow({messages,myId,currentRoom,typingUsers,mentionUsers,userAvatars,onSend,onEdit,onDeleteMessage,onPinMessage,onStarMessage,onForward,onTyping,onReaction,connState,onMenuOpen,theme,onToggleTheme,onShowStarred,onSearch}:ChatWindowProps) {
  const [input,setInput] = useState("");
  const [attachedImage,setAttachedImage] = useState<string|null>(null);
  const [now,setNow] = useState(Date.now());
  const [showEmojiPicker,setShowEmojiPicker] = useState(false);
  const [typing,setTyping] = useState(false);
  const [replyTo,setReplyTo] = useState<ChatMessage|null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const meta = ROOM_META[currentRoom] || {icon:"◈",desc:""};
  const canSend = connState === "connected" && (input.trim().length > 0 || !!attachedImage);
  const mentionMatch=input.match(/(?:^|[^A-Za-z0-9_.-])@([A-Za-z0-9_.-]*)$/);
  const mentionQuery=mentionMatch?.[1]??null;
  const mentionOptions=mentionQuery===null?[]:mentionUsers.filter(user=>user.id!==myId&&user.username.toLowerCase().includes(mentionQuery.toLowerCase())).slice(0,6);
  const insertMention=(username:string)=>{if(!mentionMatch)return;const prefix=mentionMatch[0].slice(0,mentionMatch[0].lastIndexOf("@"));setInput(input.slice(0,mentionMatch.index!)+prefix+"@"+username+" ");};

  useEffect(()=>{bottomRef.current?.scrollIntoView({behavior:"smooth"});},[messages]);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return ()=>clearInterval(timer);},[]);
  useEffect(()=>()=>clearTimeout(typingTimer.current),[]);
  const handleInput = useCallback((val:string)=>{
    setInput(val);
    if(val.trim() && !typing){setTyping(true);onTyping(true);}
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(()=>{setTyping(false);onTyping(false);},2000);
    if(!val.trim() && typing){setTyping(false);onTyping(false);}
  },[typing,onTyping]);
  const handleSend = useCallback(()=>{
    if(!canSend)return;
    onSend(attachedImage || input.trim(),replyTo?.id??null);setInput("");setAttachedImage(null);setReplyTo(null);setShowEmojiPicker(false);
    if(inputRef.current){inputRef.current.style.height="auto";inputRef.current.focus();}
    clearTimeout(typingTimer.current);
    if(typing){setTyping(false);onTyping(false);}
  },[canSend,input,attachedImage,onSend,replyTo,typing,onTyping]);

  return <section className="nc-chat-panel">
    <header className="nc-chat-header">
      <button className="nc-header-action" onClick={onMenuOpen} aria-label="Open navigation" style={{display:"none"}} id="nc-mobile-menu">☰</button>
      <div className="nc-room-symbol">{meta.icon}</div>
      <div style={{minWidth:0}}>
        <div className="nc-chat-title">#{currentRoom}</div>
        <div className="nc-chat-subtitle">{meta.desc} · {messages.length} messages in this session</div>
      </div>
      <div className="nc-header-spacer"/>
      <button type="button" className="nc-theme-toggle" onClick={onToggleTheme} aria-label={theme==="dark"?"Switch to day theme":"Switch to night theme"} title={theme==="dark"?"Day theme":"Night theme"}><span aria-hidden="true">{theme==="dark"?"☀️":"🌙"}</span><span className="nc-theme-label">{theme==="dark"?"Day":"Night"}</span></button><button type="button" className="nc-header-action" onClick={onShowStarred} title="Starred Messages" aria-label="Starred Messages">⭐</button><button type="button" className="nc-header-action" onClick={onSearch} title="Search Messages" aria-label="Search Messages">⌕</button>
      <div className="nc-live-pill"><span className="nc-status-dot"/>{connState === "connected" ? "LIVE" : connState.toUpperCase()}</div>
    </header>

    {messages.some(m=>m.pinned&&!m.deleted)&&<div aria-label="Pinned messages" style={{display:"flex",alignItems:"center",gap:8,padding:"9px 16px",borderBottom:"1px solid var(--border,rgba(150,150,170,.2))",background:"var(--panel,rgba(120,100,180,.08))",overflowX:"auto"}}><span style={{flexShrink:0}}>📌</span>{messages.filter(m=>m.pinned&&!m.deleted).map(m=><button key={m.id} type="button" onClick={()=>document.getElementById("nc-message-"+m.id)?.scrollIntoView({behavior:"smooth",block:"center"})} title="Jump to pinned message" style={{flexShrink:0,maxWidth:280,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",border:0,borderRadius:8,padding:"6px 10px",background:"var(--surface-raised,rgba(130,110,190,.14))",color:"var(--text,inherit)",textAlign:"left",cursor:"pointer",fontSize:12}}><strong>{m.username}: </strong>{messagePreview(m.content)}</button>)}</div>}
    <div className="nc-messages">
      {messages.length === 0 ? <div className="nc-empty">
        <div className="nc-empty-icon">{meta.icon}</div>
        <h3>It starts with a hello.</h3>
        <p>This is the beginning of #{currentRoom}. Start the conversation.</p>
      </div> : <>
        <div className="nc-date-divider"><span>Conversation</span></div>
        {messages.map((msg,i)=><div id={"nc-message-"+msg.id} key={msg.id || msg.clientMsgId || i}><MessageBubble message={msg} avatarDataUrl={userAvatars[msg.userId]} prevMessage={messages[i-1]} myId={myId} onReaction={onReaction} onReply={setReplyTo} onEdit={onEdit} onDelete={onDeleteMessage} onPin={onPinMessage} onStar={onStarMessage} onForward={onForward} now={now}/></div>)}
      </>}
      <div ref={bottomRef}/>
    </div>

    <div className="nc-composer-wrap" style={{position:"relative"}}>
      {replyTo&&<div className="nc-reply-preview"><span>Replying to <strong>{replyTo.username}</strong>: {messagePreview(replyTo.content).slice(0,100)}</span><button type="button" onClick={()=>setReplyTo(null)} aria-label="Cancel reply">×</button></div>}{attachedImage&&<ImageAttachmentPreview src={attachedImage} onRemove={()=>setAttachedImage(null)}/>}
      <TypingIndicator typingUsers={typingUsers}/>
      {showEmojiPicker && <div style={{position:"absolute",bottom:"76px",right:"20px",zIndex:1000}}><button type="button" onClick={()=>setShowEmojiPicker(false)} aria-label="Close emoji picker" title="Close emoji picker" style={{position:"absolute",top:6,right:6,zIndex:1001,width:28,height:28,borderRadius:8,border:"1px solid var(--border-strong,rgba(188,178,255,.25))",background:"var(--surface-raised,#171725)",color:"var(--text,#f4f2ff)",fontSize:20,lineHeight:1,cursor:"pointer"}}>×</button>
        <EmojiPicker
          onEmojiClick={(emojiData)=>handleInput(input + emojiData.emoji)}
          colorScheme={theme}
          height={360}
          width={320}
          previewConfig={{showPreview:false}}
        />
      </div>}
      {mentionQuery!==null&&mentionOptions.length>0&&<div role="listbox" aria-label="Mention suggestions" style={{position:"absolute",bottom:76,left:18,zIndex:30,minWidth:210,padding:6,borderRadius:12,background:"var(--surface-raised,#151521)",border:"1px solid var(--border-strong,rgba(188,178,255,.2))",boxShadow:"0 12px 35px rgba(0,0,0,.28)"}}>{mentionOptions.map(user=><button key={user.id} type="button" role="option" onClick={()=>insertMention(user.username)} style={{display:"flex",width:"100%",alignItems:"center",gap:9,padding:"8px 10px",border:0,borderRadius:8,background:"transparent",color:"var(--text,#f4f2ff)",cursor:"pointer",textAlign:"left"}}>@{user.username}</button>)}</div>}
      <div className="nc-composer">
        <ImageAttachmentPicker onImageReady={setAttachedImage} disabled={connState!=="connected"}/><DocumentAttachmentPicker onFileReady={setAttachedImage} disabled={connState!=="connected"}/><VideoAttachmentPicker onVideoReady={setAttachedImage} disabled={connState!=="connected"}/><VoiceMessageRecorder onAudioReady={setAttachedImage} disabled={connState!=="connected"||!!attachedImage}/><GifPicker onGifReady={setAttachedImage} disabled={connState!=="connected"}/><StickerPicker onStickerReady={setAttachedImage} disabled={connState!=="connected"}/><button type="button" onClick={()=>setShowEmojiPicker(prev=>!prev)}
          disabled={connState!=="connected"} aria-label="Open emoji picker" aria-expanded={showEmojiPicker}
          style={{background:"transparent",border:0,padding:"6px",fontSize:22,cursor:"pointer",opacity:connState==="connected"?1:.4}}>
          😊
        </button>
        <textarea ref={inputRef} value={input} onChange={e=>handleInput(e.target.value)}
          onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();handleSend();}}}
          onInput={e=>{const el=e.currentTarget;el.style.height="auto";el.style.height=Math.min(el.scrollHeight,120)+"px";}}
          placeholder={connState==="connected" ? `Write a message to #${currentRoom}…` : "Reconnecting to Nexus…"}
          disabled={connState!=="connected"} rows={1} aria-label="Message input"/>
        <button className="nc-send" onClick={handleSend} disabled={!canSend} aria-label="Send message">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>
        </button>
      </div>
      <div className="nc-composer-hint">↵ Enter to send <span style={{opacity:.5}}>·</span> Shift + Enter for a new line</div>
    </div>
    <style>{`@media(max-width:680px){#nc-mobile-menu{display:grid!important;}}`}</style>
  </section>;
}
