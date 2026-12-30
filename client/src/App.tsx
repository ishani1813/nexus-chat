import { useState, useCallback, useRef, useEffect } from "react";
import { useWebSocket } from "./hooks/useWebSocket";
import { JoinScreen } from "./components/JoinScreen";
import { Sidebar } from "./components/Sidebar";
import { ChatWindow } from "./components/ChatWindow";
import { DirectMessageWindow } from "./components/DirectMessageWindow";
import { MetricsDashboard } from "./components/MetricsDashboard";
import { genClientId } from "./utils/helpers";
import type { ChatMessage, DirectMessage, Metrics, RoomId, ServerMessage, TypingUser, UserSummary } from "./types";
import { clearSession, loadSession } from "./utils/api";
import type { AuthResult } from "./utils/api";

type Phase = "join" | "chat";

export default function App() {
  const [phase,setPhase] = useState<Phase>("join");
  const [theme,setTheme] = useState<"dark"|"light">(() => localStorage.getItem("nexuschat-theme") === "light" ? "light" : "dark");
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem("nexuschat-theme", theme); }, [theme]);
  const [showMetrics,setShowMetrics] = useState(false);
  const [mobileSidebar,setMobileSidebar] = useState(false);
  const [myUsername,setMyUsername] = useState<string|null>(null);
  const [myUserId,setMyUserId] = useState<string|null>(null);
  const [currentRoom,setCurrentRoom] = useState<RoomId>("general");
  const [rooms] = useState<RoomId[]>(["general","engineering","random","design"]);
  const [messages,setMessages] = useState<ChatMessage[]>([]);
  const [users,setUsers] = useState<UserSummary[]>([]);
  const [dmUsers,setDmUsers] = useState<Array<{id:string;username:string}>>([]);
  const [activeDm,setActiveDm] = useState<{id:string;username:string}|null>(null);
  const [dmMessages,setDmMessages] = useState<DirectMessage[]>([]);
  const [typingUsers,setTypingUsers] = useState<TypingUser[]>([]);
  const [metrics,setMetrics] = useState<Metrics|null>(null);
  const [errorBanner,setErrorBanner] = useState<string|null>(null);
  const typingTimers = useRef(new Map<string,ReturnType<typeof setTimeout>>());
  const errorTimer = useRef<ReturnType<typeof setTimeout>|undefined>(undefined);

  const handleMessage = useCallback((msg:ServerMessage)=>{
    switch(msg.type){
      case "joined":
        setCurrentRoom(msg.room);setUsers(msg.users||[]);
        setMessages((msg.history||[]).map(m=>({...m,deliveryStatus:"delivered" as const})));
        setTypingUsers([]);if(msg.metrics)setMetrics(msg.metrics);setPhase("chat");break;
      case "room_switched":
        setCurrentRoom(msg.room);setUsers(msg.users||[]);
        setMessages((msg.history||[]).map(m=>({...m,deliveryStatus:"delivered" as const})));
        setTypingUsers([]);break;
      case "message": {
        const incoming:ChatMessage={...msg.message,deliveryStatus:"delivered"};
        setMessages(prev=>prev.some(m=>m.id===incoming.id||(m.clientMsgId&&m.clientMsgId===incoming.clientMsgId))?prev:[...prev,incoming]);break;
      }
      case "reaction_update":
        setMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,reactions:msg.reactions}:m));
        break;
      case "message_ack":
        setMessages(prev=>prev.map(m=>m.clientMsgId===msg.clientMsgId?{...m,id:msg.serverId,deliveryStatus:msg.delivered>0?"delivered" as const:"sent" as const}:m));break;
      case "user_joined":
        setUsers(msg.users||[]);setMessages(prev=>[...prev,{id:`sys_${Date.now()}`,type:"system",userId:msg.userId,username:msg.username,room:currentRoom,content:`${msg.username} joined the room`,timestamp:new Date().toISOString()}]);break;
      case "user_left":
        setUsers(msg.users||[]);setMessages(prev=>[...prev,{id:`sys_${Date.now()}`,type:"system",userId:msg.userId,username:msg.username,room:currentRoom,content:`${msg.username} left the room`,timestamp:new Date().toISOString()}]);
        setTypingUsers(prev=>prev.filter(u=>u.userId!==msg.userId));break;
      case "typing": {
        const {userId,username,isTyping}=msg;
        if(typingTimers.current.has(userId))clearTimeout(typingTimers.current.get(userId));
        if(isTyping){setTypingUsers(prev=>prev.find(u=>u.userId===userId)?prev:[...prev,{userId,username}]);typingTimers.current.set(userId,setTimeout(()=>setTypingUsers(prev=>prev.filter(u=>u.userId!==userId)),3000));}
        else setTypingUsers(prev=>prev.filter(u=>u.userId!==userId));break;
      }
      case "dm_users":
        setDmUsers(msg.users);
        break;
      case "dm_history":
        if(activeDm?.id===msg.user.id) setDmMessages(msg.messages);
        break;
      case "dm_message": {
        const m=msg.message;
        if(activeDm && myUserId && ((m.senderId===myUserId && m.recipientId===activeDm.id)||(m.senderId===activeDm.id && m.recipientId===myUserId))) {
          setDmMessages(prev=>prev.some(item=>item.id===m.id)?prev:[...prev,m]);
        }
        break;
      }
      case "error":
        clearTimeout(errorTimer.current);setErrorBanner(msg.message);errorTimer.current=setTimeout(()=>setErrorBanner(null),4000);break;
      default:break;
    }
  },[currentRoom,activeDm,myUserId]);

  const handleMetrics = useCallback((m:Metrics)=>setMetrics(m),[]);
  const {state:connState,rtt,sendMessage,join,switchRoom,sendTyping,sendReaction,requestDmUsers,openDm,sendDirectMessage,logout}=useWebSocket({onMessage:handleMessage,onMetrics:handleMetrics});
  useEffect(()=>{if(phase==="chat"&&connState==="connected")requestDmUsers();},[phase,connState,requestDmUsers]);
  const handleOpenDm=useCallback((user:{id:string;username:string})=>{setActiveDm(user);setDmMessages([]);openDm(user.id);},[openDm]);
  const handleJoin = useCallback((auth:AuthResult,room:RoomId)=>{setMyUsername(auth.user.username);setMyUserId(auth.user.id);join(auth.token,room);},[join]);

  // Restore the saved login after a page refresh.
  useEffect(() => {
    const saved = loadSession();
    if (saved) {
      setMyUsername(saved.user.username);
      setMyUserId(saved.user.id);
      join(saved.token, "general");
    }
  }, [join]);
  const handleLogout = useCallback(() => {
    clearSession();
    logout();
    setMyUsername(null);setMyUserId(null);setMessages([]);setUsers([]);setDmUsers([]);setActiveDm(null);setDmMessages([]);setTypingUsers([]);
    setCurrentRoom("general");setShowMetrics(false);setPhase("join");
  },[logout]);

  const handleSend = useCallback((content:string,replyToId?:string|null)=>{
    const clientMsgId=genClientId();
    setMessages(prev=>[...prev,{id:clientMsgId,clientMsgId,isMine:true,userId:myUserId??"",username:myUsername??"",content,room:currentRoom,timestamp:new Date().toISOString(),replyToId:replyToId??null,deliveryStatus:"sending"}]);
    sendMessage(content,clientMsgId,replyToId);
  },[myUserId,myUsername,currentRoom,sendMessage]);
  const handleReaction = useCallback((messageId:string,emoji:string)=>sendReaction(messageId,emoji),[sendReaction]);
  const handleRoomSwitch = useCallback((room:RoomId)=>{if(room!==currentRoom)switchRoom(room);},[currentRoom,switchRoom]);
  const handleTyping = useCallback((isTyping:boolean)=>sendTyping(isTyping),[sendTyping]);

  if(phase==="join")return <JoinScreen rooms={rooms} onJoin={handleJoin} connState={connState}/>;

  return <div className="nc-app">
    <div className="nc-sidebar-wrap">
      <Sidebar rooms={rooms} currentRoom={currentRoom} onRoomSwitch={handleRoomSwitch} users={users} metrics={metrics} connState={connState} rtt={rtt} onLogout={handleLogout} currentUserId={myUserId} dmUsers={dmUsers} activeDmId={activeDm?.id??null} onOpenDm={handleOpenDm}/>
    </div>
    {mobileSidebar&&<div className="nc-mobile-overlay" onClick={()=>setMobileSidebar(false)}>
      <div onClick={e=>e.stopPropagation()}>
        <Sidebar rooms={rooms} currentRoom={currentRoom} onRoomSwitch={room=>{handleRoomSwitch(room);setMobileSidebar(false);}} users={users} metrics={metrics} connState={connState} rtt={rtt} onMobileClose={()=>setMobileSidebar(false)} onLogout={handleLogout} currentUserId={myUserId} dmUsers={dmUsers} activeDmId={activeDm?.id??null} onOpenDm={handleOpenDm}/>
      </div>
    </div>}
    {errorBanner&&<div className="nc-error-toast" role="alert">{errorBanner}</div>}
    <main className="nc-main">
      {showMetrics?<MetricsDashboard metrics={metrics} onBack={()=>setShowMetrics(false)}/>:activeDm?<DirectMessageWindow user={activeDm} messages={dmMessages} myId={myUserId} connState={connState} onSend={content=>sendDirectMessage(activeDm.id,content)} onBackToRoom={()=>setActiveDm(null)}/>:<ChatWindow messages={messages} myId={myUserId} currentRoom={currentRoom} typingUsers={typingUsers} onSend={handleSend} onTyping={handleTyping} onReaction={handleReaction} connState={connState} onMenuOpen={()=>setMobileSidebar(true)} theme={theme} onToggleTheme={()=>setTheme(v=>v==="dark"?"light":"dark")}/>}
    </main>
    <button className="nc-header-action" onClick={()=>setShowMetrics(v=>!v)} title={showMetrics?"Back to chat":"View performance dashboard"} aria-label={showMetrics?"Back to chat":"View performance dashboard"} style={{position:"fixed",right:25,bottom:25,zIndex:60,width:44,height:44,borderRadius:14,background:"linear-gradient(145deg,#a98dff,#7955f5)",color:"#fff",border:"1px solid rgba(255,255,255,.2)",boxShadow:"0 8px 25px rgba(121,85,245,.32)"}}>
      {showMetrics?"✦":"⌁"}
    </button>
  </div>;
}
