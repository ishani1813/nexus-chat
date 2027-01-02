import { useState, useCallback, useRef, useEffect } from "react";
import { useWebSocket } from "./hooks/useWebSocket";
import { JoinScreen } from "./components/JoinScreen";
import { Sidebar } from "./components/Sidebar";
import { ChatWindow } from "./components/ChatWindow";
import { DirectMessageWindow } from "./components/DirectMessageWindow";
import { GroupChatWindow } from "./components/GroupChatWindow";
import { MetricsDashboard } from "./components/MetricsDashboard";
import { genClientId } from "./utils/helpers";
import type { ChatMessage, DirectMessage, GroupInvitation, GroupMentionNotification, GroupMember, GroupMessage, GroupSummary, Metrics, RoomId, ServerMessage, TypingUser, UserSummary, UserProfile } from "./types";
import { clearSession, loadSession } from "./utils/api";
import type { AuthResult } from "./utils/api";
import { messagePreview } from "./components/ImageAttachment";
import { Avatar } from "./components/Avatar";

const AVATAR_PRESETS = [{"id":"panda","category":"Animals","emoji":"🐼","bg":"#dcefe5"},{"id":"fox","category":"Animals","emoji":"🦊","bg":"#ffe0c2"},{"id":"cat","category":"Animals","emoji":"🐱","bg":"#ffe6b8"},{"id":"dog","category":"Animals","emoji":"🐶","bg":"#f5dfc7"},{"id":"lion","category":"Animals","emoji":"🦁","bg":"#ffdf8a"},{"id":"frog","category":"Animals","emoji":"🐸","bg":"#d7f0c6"},{"id":"sun","category":"Nature","emoji":"🌞","bg":"#ffe7a3"},{"id":"flower","category":"Nature","emoji":"🌸","bg":"#ffe0eb"},{"id":"leaf","category":"Nature","emoji":"🍃","bg":"#d5f1d5"},{"id":"mushroom","category":"Nature","emoji":"🍄","bg":"#f7d6d1"},{"id":"butterfly","category":"Nature","emoji":"🦋","bg":"#d9e5ff"},{"id":"star","category":"Space","emoji":"⭐","bg":"#242c55"},{"id":"moon","category":"Space","emoji":"🌙","bg":"#303a68"},{"id":"alien","category":"Space","emoji":"👽","bg":"#d9f0c8"},{"id":"rocket","category":"Space","emoji":"🚀","bg":"#dce8ff"},{"id":"planet","category":"Space","emoji":"🪐","bg":"#e8dcff"},{"id":"smile","category":"Expressions","emoji":"😎","bg":"#ffdf9c"},{"id":"cool","category":"Expressions","emoji":"🥳","bg":"#ffd6d9"},{"id":"love","category":"Expressions","emoji":"🥰","bg":"#ffe0eb"},{"id":"happy","category":"Expressions","emoji":"🤩","bg":"#fff0b8"},{"id":"pizza","category":"Food","emoji":"🍕","bg":"#ffe1bd"},{"id":"strawberry","category":"Food","emoji":"🍓","bg":"#ffd8df"},{"id":"avocado","category":"Food","emoji":"🥑","bg":"#dff0c8"},{"id":"boba","category":"Food","emoji":"🧋","bg":"#e8d8c8"},{"id":"donut","category":"Food","emoji":"🍩","bg":"#f8d9ed"}];

function createPresetAvatarDataUrl(emoji:string,bg:string){
  const canvas=document.createElement("canvas");canvas.width=256;canvas.height=256;
  const context=canvas.getContext("2d");if(!context)return "";
  context.fillStyle=bg;context.fillRect(0,0,256,256);
  context.textAlign="center";context.textBaseline="middle";context.font='150px "Apple Color Emoji", "Noto Color Emoji", sans-serif';
  context.fillText(emoji,128,132);
  return canvas.toDataURL("image/jpeg",0.9);
}

type Phase = "join" | "chat";

export default function App() {
  const [phase,setPhase] = useState<Phase>("join");
  const [theme,setTheme] = useState<"dark"|"light">(() => localStorage.getItem("nexuschat-theme") === "light" ? "light" : "dark");
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem("nexuschat-theme", theme); }, [theme]);
  const [showMetrics,setShowMetrics] = useState(false);
  const [mobileSidebar,setMobileSidebar] = useState(false);
  const [myUsername,setMyUsername] = useState<string|null>(null);
  const [myUserId,setMyUserId] = useState<string|null>(null);
  const [userProfile,setUserProfile] = useState<UserProfile|null>(null);
  const [viewedProfile,setViewedProfile] = useState<UserProfile|null>(null);
  const [showProfileEditor,setShowProfileEditor] = useState(false);
  const [profileDraft,setProfileDraft] = useState({displayName:"",bio:"",status:""});
  const [avatarDraft,setAvatarDraft] = useState("");
  const [avatarCategory,setAvatarCategory] = useState("All");
  const [selectedAvatarId,setSelectedAvatarId] = useState("");
  const [currentRoom,setCurrentRoom] = useState<RoomId>("general");
  const [rooms] = useState<RoomId[]>(["general","engineering","random","design"]);
  const [messages,setMessages] = useState<ChatMessage[]>([]);
  const [users,setUsers] = useState<UserSummary[]>([]);
  const [dmUsers,setDmUsers] = useState<Array<{id:string;username:string;avatarDataUrl?:string}>>([]);
  const [blockedUsers,setBlockedUsers] = useState<Array<{id:string;username:string;avatarDataUrl?:string}>>([]);
  const [activeDmBlockedBy,setActiveDmBlockedBy] = useState(false);
  const [mutedConversations,setMutedConversations] = useState<string[]>([]);
  const [archivedConversations,setArchivedConversations] = useState<string[]>([]);
  const [archiveReadyFor,setArchiveReadyFor] = useState<string|null>(null);
  useEffect(()=>{if(!myUserId){setArchiveReadyFor(null);setArchivedConversations([]);return;}try{const saved=JSON.parse(localStorage.getItem("nexuschat-archived-"+myUserId)||"[]");setArchivedConversations(Array.isArray(saved)?saved.filter((v):v is string=>typeof v==="string"&&/^(dm|group):/.test(v)):[]);}catch{setArchivedConversations([]);}setArchiveReadyFor(myUserId);},[myUserId]);
  useEffect(()=>{if(myUserId&&archiveReadyFor===myUserId)localStorage.setItem("nexuschat-archived-"+myUserId,JSON.stringify(archivedConversations));},[myUserId,archiveReadyFor,archivedConversations]);
  const [activeDm,setActiveDm] = useState<{id:string;username:string;avatarDataUrl?:string}|null>(null);
  const [dmMessages,setDmMessages] = useState<DirectMessage[]>([]);
  const [groups,setGroups] = useState<GroupSummary[]>([]);
  const [groupInvitations,setGroupInvitations] = useState<GroupInvitation[]>([]);
  const [groupMentionNotifications,setGroupMentionNotifications] = useState<GroupMentionNotification[]>([]);
  const [pendingMentionJump,setPendingMentionJump] = useState<string|null>(null);
  const [activeGroup,setActiveGroup] = useState<GroupSummary|null>(null);
  const [groupMessages,setGroupMessages] = useState<GroupMessage[]>([]);
  const [showStarredMessages,setShowStarredMessages] = useState(false);
  const [showMessageSearch,setShowMessageSearch] = useState(false);
  const [messageSearchQuery,setMessageSearchQuery] = useState("");
  const [messageSearchResults,setMessageSearchResults] = useState<Array<{id:string;scope:"room"|"dm"|"group";scopeId:string;content:string;timestamp:string;senderUsername:string;contextName:string;otherUserId?:string}>>([]);
  const [starredMessages,setStarredMessages] = useState<Array<{id:string;scope:"room"|"dm"|"group";scopeId:string;content:string;timestamp:string;senderUsername:string;contextName:string;otherUserId?:string}>>([]);
  const [pendingStarredJump,setPendingStarredJump] = useState<{id:string;scope:"room"|"dm"|"group"}|null>(null);
  const [forwardingMessage,setForwardingMessage] = useState<{content:string;username?:string;senderUsername?:string}|null>(null);
  const [forwardSearch,setForwardSearch] = useState("");
  const [forwardTarget,setForwardTarget] = useState<string>("");
  const [groupMembers,setGroupMembers] = useState<GroupMember[]>([]);
  const [hiddenMessageIds,setHiddenMessageIds] = useState<string[]>([]);
  const [hiddenReadyFor,setHiddenReadyFor] = useState<string|null>(null);
  useEffect(()=>{if(!myUserId){setHiddenReadyFor(null);setHiddenMessageIds([]);return;}try{const saved=JSON.parse(localStorage.getItem("nexuschat-hidden-"+myUserId)||"[]");setHiddenMessageIds(Array.isArray(saved)?saved.filter((v):v is string=>typeof v==="string"):[]);}catch{setHiddenMessageIds([]);}setHiddenReadyFor(myUserId);},[myUserId]);
  useEffect(()=>{if(myUserId&&hiddenReadyFor===myUserId)localStorage.setItem("nexuschat-hidden-"+myUserId,JSON.stringify(hiddenMessageIds));},[myUserId,hiddenReadyFor,hiddenMessageIds]);
  const [unreadCounts,setUnreadCounts] = useState<Record<string,number>>({});
  const [unreadReadyFor,setUnreadReadyFor]=useState<string|null>(null);
  useEffect(()=>{ if(!myUserId){setUnreadReadyFor(null);return;} try{const saved=JSON.parse(localStorage.getItem(`nexuschat-unread-${myUserId}`)||"{}");setUnreadCounts(saved&&typeof saved==="object"&&!Array.isArray(saved)?saved:{});}catch{setUnreadCounts({});} setUnreadReadyFor(myUserId); },[myUserId]);
  useEffect(()=>{if(myUserId&&unreadReadyFor===myUserId)localStorage.setItem(`nexuschat-unread-${myUserId}`,JSON.stringify(unreadCounts));},[myUserId,unreadReadyFor,unreadCounts]);
  const changeUnread=(key:string,delta:number)=>setUnreadCounts(prev=>({...prev,[key]:Math.max(0,(prev[key]||0)+delta)}));
  const clearUnread=(key:string)=>setUnreadCounts(prev=>({...prev,[key]:0}));
  const [typingUsers,setTypingUsers] = useState<TypingUser[]>([]);
  const [dmTypingUsers,setDmTypingUsers] = useState<TypingUser[]>([]);
  const [groupTypingUsers,setGroupTypingUsers] = useState<TypingUser[]>([]);
  const [metrics,setMetrics] = useState<Metrics|null>(null);
  const [errorBanner,setErrorBanner] = useState<string|null>(null);
  const typingTimers = useRef(new Map<string,ReturnType<typeof setTimeout>>());
  const errorTimer = useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const markRoomReadRef = useRef<(room:RoomId,ids:string[])=>boolean>(()=>false);
  const markDirectReadRef = useRef<(conversationId:string,ids:string[])=>boolean>(()=>false);
  const markGroupReadRef = useRef<(groupId:string,ids:string[])=>boolean>(()=>false);

  const handleMessage = useCallback((msg:ServerMessage)=>{
    switch(msg.type){
      case "user_profile": if(msg.profile.userId===myUserId){setUserProfile(msg.profile);setProfileDraft({displayName:msg.profile.displayName,bio:msg.profile.bio,status:msg.profile.status});}else setViewedProfile(msg.profile);break;
      case "user_avatar_updated": setUsers(prev=>prev.map(u=>u.id===msg.userId?{...u,avatarDataUrl:msg.avatarDataUrl}:u));setDmUsers(prev=>prev.map(u=>u.id===msg.userId?{...u,avatarDataUrl:msg.avatarDataUrl}:u));setGroupMembers(prev=>prev.map(u=>u.id===msg.userId?{...u,avatarDataUrl:msg.avatarDataUrl}:u));setActiveDm(prev=>prev?.id===msg.userId?{...prev,avatarDataUrl:msg.avatarDataUrl}:prev);setMessages(prev=>prev.map(m=>m.userId===msg.userId?{...m,avatarDataUrl:msg.avatarDataUrl}:m));setDmMessages(prev=>prev.map(m=>m.senderId===msg.userId?{...m,avatarDataUrl:msg.avatarDataUrl}:m));setGroupMessages(prev=>prev.map(m=>m.senderId===msg.userId?{...m,avatarDataUrl:msg.avatarDataUrl}:m));break;
      case "joined":
        setCurrentRoom(msg.room);clearUnread(`room:${msg.room}`);setUsers(msg.users||[]);
        setMessages((msg.history||[]).map(m=>({...m,deliveryStatus:m.read?"read":m.delivered?"delivered":"sent"})));
        setTypingUsers([]);if(msg.metrics)setMetrics(msg.metrics);setPhase("chat");break;
      case "room_switched":
        setCurrentRoom(msg.room);clearUnread(`room:${msg.room}`);setUsers(msg.users||[]);
        setMessages((msg.history||[]).map(m=>({...m,deliveryStatus:m.read?"read":m.delivered?"delivered":"sent"})));
        setTypingUsers([]);break;
      case "message": {
        const incoming:ChatMessage={...msg.message,deliveryStatus:msg.message.read?"read":msg.message.delivered?"delivered":"delivered"};
        if(incoming.room===currentRoom && !activeDm && !activeGroup) setMessages(prev=>prev.some(m=>m.id===incoming.id||(m.clientMsgId&&m.clientMsgId===incoming.clientMsgId))?prev:[...prev,incoming]);
        if(incoming.userId!==myUserId){ if(incoming.room===currentRoom && !activeDm && !activeGroup && document.visibilityState==="visible") { clearUnread(`room:${incoming.room}`); markRoomReadRef.current(incoming.room,[incoming.id]); } else changeUnread(`room:${incoming.room}`,1); }
        break;
      }
      case "message_pinned":
        if(msg.scope==="room" && msg.room) setMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,pinned:msg.pinned}:m));
        if(msg.scope==="dm" && msg.conversationId) setDmMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,pinned:msg.pinned}:m));
        if(msg.scope==="group" && msg.groupId) setGroupMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,pinned:msg.pinned}:m));
        break;
      case "message_starred":
        if(msg.scope==="room" && msg.room) setMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,starred:msg.starred}:m));
        if(msg.scope==="dm" && msg.conversationId) setDmMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,starred:msg.starred}:m));
        if(msg.scope==="group" && msg.groupId) setGroupMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,starred:msg.starred}:m));
        if(!msg.starred) setStarredMessages(prev=>prev.filter(m=>m.id!==msg.messageId));
        break;
      case "starred_messages_list": setStarredMessages(msg.messages); break;
      case "message_search_results": setMessageSearchResults(msg.messages); break;
      case "message_deleted":
        if(msg.scope==="room" && msg.room===currentRoom) setMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,content:"This message was deleted",deleted:true,edited:false,reactions:[]}:m));
        if(msg.scope==="dm" && msg.conversationId) setDmMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,content:"This message was deleted",deleted:true,edited:false,reactions:[]}:m));
        if(msg.scope==="group" && msg.groupId) setGroupMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,content:"This message was deleted",deleted:true,edited:false,reactions:[]}:m));
        break;
      case "message_edited":
        if(msg.scope==="room" && msg.room===currentRoom) setMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,content:msg.content,edited:true}:m));
        if(msg.scope==="dm" && msg.conversationId) setDmMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,content:msg.content,edited:true}:m));
        if(msg.scope==="group" && msg.groupId) setGroupMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,content:msg.content,edited:true}:m));
        break;
      case "room_read":
        if(currentRoom===msg.room) setMessages(prev=>prev.map(m=>msg.messageIds.includes(m.id)?{...m,deliveryStatus:"read" as any,read:true}:m));
        break;
      case "reaction_update":
        setMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,reactions:msg.reactions}:m));
        break;
      case "message_ack":
        setMessages(prev=>prev.map(m=>m.clientMsgId===msg.clientMsgId?{...m,id:msg.serverId,deliveryStatus:m.read?"read":msg.delivered>0?"delivered":"sent"}:m));break;
      case "user_joined":
        setUsers(msg.users||[]);setMessages(prev=>[...prev,{id:`sys_${Date.now()}`,type:"system",userId:msg.userId,username:msg.username,room:currentRoom,content:`${msg.username} joined the room`,timestamp:new Date().toISOString()}]);break;
      case "user_left":
        setUsers(msg.users||[]);setMessages(prev=>[...prev,{id:`sys_${Date.now()}`,type:"system",userId:msg.userId,username:msg.username,room:currentRoom,content:`${msg.username} left the room`,timestamp:new Date().toISOString()}]);
        setTypingUsers(prev=>prev.filter(u=>u.userId!==msg.userId));break;
      case "typing": {
        const {userId,username,isTyping}=msg; const scope=msg.scope||"room";
        const scopeId=scope==="dm"?msg.conversationId||"":scope==="group"?msg.groupId||"":currentRoom;
        const activeScopeId=scope==="dm"&&activeDm&&myUserId?[activeDm.id,myUserId].sort().join(":"):scope==="group"?activeGroup?.id:currentRoom;
        if(scopeId!==activeScopeId)return;
        const key=scope+":"+scopeId+":"+userId;
        if(typingTimers.current.has(key))clearTimeout(typingTimers.current.get(key));
        const update=scope==="dm"?setDmTypingUsers:scope==="group"?setGroupTypingUsers:setTypingUsers;
        if(isTyping){update(prev=>prev.find(u=>u.userId===userId)?prev:[...prev,{userId,username}]);typingTimers.current.set(key,setTimeout(()=>update(prev=>prev.filter(u=>u.userId!==userId)),3000));}
        else update(prev=>prev.filter(u=>u.userId!==userId)); break;
      }
      case "muted_conversations": setMutedConversations(msg.keys); break;
      case "mute_updated": setMutedConversations(prev=>msg.muted?[...new Set([...prev,msg.key])]:prev.filter(key=>key!==msg.key)); break;
      case "archived_conversations": setArchivedConversations(msg.keys); break;
      case "archive_updated": setArchivedConversations(prev=>msg.archived?[...new Set([...prev,msg.key])]:prev.filter(key=>key!==msg.key)); break;
      case "dm_conversation_cleared":
        if(activeDm?.id===msg.otherUserId)setDmMessages([]);
        setStarredMessages(prev=>prev.filter(item=>!(item.scope==="dm"&&item.otherUserId===msg.otherUserId)));
        setMessageSearchResults(prev=>prev.filter(item=>!(item.scope==="dm"&&item.otherUserId===msg.otherUserId)));
        clearUnread("dm:"+msg.otherUserId);
        break;
      case "dm_conversation_deleted":
        setDmUsers(prev=>prev.filter(user=>user.id!==msg.otherUserId));
        setArchivedConversations(prev=>prev.filter(key=>key!=="dm:"+msg.otherUserId));
        setMutedConversations(prev=>prev.filter(key=>key!=="dm:"+msg.otherUserId));
        setStarredMessages(prev=>prev.filter(item=>!(item.scope==="dm"&&item.otherUserId===msg.otherUserId)));
        setMessageSearchResults(prev=>prev.filter(item=>!(item.scope==="dm"&&item.otherUserId===msg.otherUserId)));
        if(activeDm?.id===msg.otherUserId){setActiveDm(null);setDmMessages([]);}
        clearUnread("dm:"+msg.otherUserId);
        break;
      case "dm_users":
        setDmUsers(msg.users);
        break;
      case "dm_block_list":
        setBlockedUsers(msg.users);
        break;
      case "dm_block_updated":
        if(msg.blocked&&activeDm?.id===msg.targetUserId){setActiveDm(null);setDmMessages([]);setActiveDmBlockedBy(false);}
        if(activeDm?.id===msg.blockerId)setActiveDmBlockedBy(msg.blocked);
        break;
      case "dm_history":
        clearUnread(`dm:${msg.user.id}`);
        if(activeDm?.id===msg.user.id) { setActiveDmBlockedBy(!!msg.blockedByUser); setDmMessages(msg.messages); const ids=msg.messages.filter(m=>m.senderId!==myUserId).map(m=>m.id); if(ids.length) markDirectReadRef.current(msg.messages[0]?.conversationId??"",ids); }
        break;
      case "group_invitations":
        setGroupInvitations(msg.invitations);
        break;
      case "group_mention_notifications":
        setGroupMentionNotifications(msg.notifications);
        break;
      case "group_mention_notification":
        setGroupMentionNotifications(prev=>[msg.notification,...prev.filter(item=>item.id!==msg.notification.id)].slice(0,50));
        break;
      case "groups_list":
        setGroups(msg.groups);
        setActiveGroup(current => current ? (msg.groups.find(g => g.id === current.id) ?? null) : null);
        break;
      case "group_created":
        setGroups(prev=>[msg.group,...prev.filter(g=>g.id!==msg.group.id)]);
        setActiveGroup(msg.group);setActiveDm(null);setGroupMessages([]);setGroupMembers([]);
        break;
      case "group_history":
        clearUnread(`group:${msg.group.id}`);
        if(activeGroup?.id===msg.group.id) setGroupMessages(msg.messages);
        break;
      case "group_members":
        if(activeGroup?.id===msg.groupId) setGroupMembers(msg.members);
        break;
      case "group_deleted":
        setGroups(prev=>prev.filter(g=>g.id!==msg.groupId));
        if(activeGroup?.id===msg.groupId){setActiveGroup(null);setGroupMessages([]);}
        break;
      case "group_left":
      case "group_member_removed":
        if(msg.userId===myUserId){setGroups(prev=>prev.filter(g=>g.id!==msg.groupId));if(activeGroup?.id===msg.groupId){setActiveGroup(null);setGroupMessages([]);setGroupMembers([]);}}
        else {setGroups(prev=>prev.map(g=>g.id===msg.groupId?{...g,memberCount:Math.max(1,g.memberCount-1)}:g));if(activeGroup?.id===msg.groupId)setGroupMembers(prev=>prev.filter(member=>member.id!==msg.userId));}
        break;
      case "group_message": {
        const m=msg.message;
        const viewingGroup = activeGroup?.id===m.groupId && document.visibilityState==="visible";
        if(viewingGroup) {
          setGroupTypingUsers(prev=>prev.filter(u=>u.userId!==m.senderId));
          setGroupMessages(prev=>prev.some(item=>item.id===m.id)?prev:[...prev,m]);
          if(m.senderId!==myUserId) markGroupReadRef.current(m.groupId,[m.id]);
        } else if(m.senderId!==myUserId && !mutedConversations.includes(`group:${m.groupId}`)) changeUnread(`group:${m.groupId}`,1);
        break;
      }
      case "group_read":
        if(activeGroup?.id===msg.groupId) setGroupMessages(prev=>prev.map(item=>msg.messageIds.includes(item.id)?{...item,read:true}:item));
        break;
      case "dm_reaction_update":
        setDmMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,reactions:msg.reactions}:m));
        break;
      case "group_reaction_update":
        setGroupMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,reactions:msg.reactions}:m));
        break;
      case "dm_read":
        setDmMessages(prev=>prev.map(m=>m.conversationId===msg.conversationId&&msg.messageIds.includes(m.id)?{...m,read:true}:m));
        break;
      case "dm_message": {
        const m=msg.message;
        const matchingDm = !!activeDm && !!myUserId && ((m.senderId===myUserId && m.recipientId===activeDm.id)||(m.senderId===activeDm.id && m.recipientId===myUserId));
        const viewingDm = matchingDm && document.visibilityState==="visible";
        if(viewingDm) {
          setDmTypingUsers(prev=>prev.filter(u=>u.userId!==m.senderId));
          setDmMessages(prev=>prev.some(item=>item.id===m.id)?prev:[...prev,m]);
          if(m.senderId!==myUserId) markDirectReadRef.current(m.conversationId,[m.id]);
        } else if(m.senderId!==myUserId && !mutedConversations.includes(`dm:${m.senderId}`)) changeUnread(`dm:${m.senderId}`,1);
        break;
      }
      case "error":
        clearTimeout(errorTimer.current);setErrorBanner(msg.message);errorTimer.current=setTimeout(()=>setErrorBanner(null),4000);break;
      default:break;
    }
  },[currentRoom,activeDm,activeGroup,myUserId,dmMessages,mutedConversations]);

  const handleMetrics = useCallback((m:Metrics)=>setMetrics(m),[]);
  const {state:connState,rtt,sendMessage,editMessage,deleteMessage,pinMessage,starMessage,requestStarredMessages, searchMessages,join,switchRoom,requestUserProfile,viewUserProfile,updateUserProfile,sendTyping,sendReaction,requestDmUsers,requestDmBlockList,setDmBlocked,requestMutedConversations,setConversationMuted,requestArchivedConversations,setConversationArchived,clearDirectConversation,deleteDirectConversation,openDm,sendDirectMessage,sendDmReaction,sendGroupReaction,requestGroups,requestGroupInvitations,requestGroupMentionNotifications,markGroupMentionNotificationRead,respondToGroupInvitation,createGroup,openGroup,requestGroupMembers,sendGroupMessage,markGroupMessagesRead,markRoomMessagesRead,markDirectMessagesRead,deleteGroup,inviteToGroup,leaveGroup,transferGroupAdmin,removeGroupMember,setGroupMemberAdmin,logout}=useWebSocket({onMessage:handleMessage,onMetrics:handleMetrics});
  markRoomReadRef.current=markRoomMessagesRead;
  markDirectReadRef.current=markDirectMessagesRead;
  markGroupReadRef.current=markGroupMessagesRead;
  useEffect(()=>{
    const acknowledgeVisibleRoom=()=>{
      if(phase!=="chat" || document.visibilityState!=="visible" || activeDm || activeGroup) return;
      const ids=messages.filter(message=>message.userId!==myUserId && !message.read).map(message=>message.id);
      if(ids.length){ clearUnread(`room:${currentRoom}`); markRoomReadRef.current(currentRoom,ids); }
    };
    acknowledgeVisibleRoom();
    document.addEventListener("visibilitychange",acknowledgeVisibleRoom);
    window.addEventListener("focus",acknowledgeVisibleRoom);
    return ()=>{ document.removeEventListener("visibilitychange",acknowledgeVisibleRoom); window.removeEventListener("focus",acknowledgeVisibleRoom); };
  },[phase,currentRoom,activeDm,activeGroup,messages,myUserId]);
  useEffect(()=>{if(phase==="chat"&&connState==="connected"){requestUserProfile();requestDmUsers();requestDmBlockList();requestMutedConversations();requestArchivedConversations();requestGroups();requestGroupInvitations();requestGroupMentionNotifications();}},[phase,connState,requestUserProfile,requestDmUsers,requestDmBlockList,requestMutedConversations,requestArchivedConversations,requestGroups,requestGroupInvitations,requestGroupMentionNotifications]);
  useEffect(()=>{if(activeGroup&&connState==="connected")requestGroupMembers(activeGroup.id);},[activeGroup?.id,connState,requestGroupMembers]);
  const handleOpenDm=useCallback((user:{id:string;username:string;avatarDataUrl?:string})=>{clearUnread(`dm:${user.id}`);setActiveDmBlockedBy(false);setDmTypingUsers([]);setGroupTypingUsers([]);setActiveDm(user);setActiveGroup(null);setDmMessages([]);openDm(user.id);},[openDm]);
  const handleClearDirectConversation=useCallback((userId:string)=>{if(!clearDirectConversation(userId)){setErrorBanner("Not connected. Please try again.");return;}setDmMessages([]);setStarredMessages(prev=>prev.filter(item=>!(item.scope==="dm"&&item.otherUserId===userId)));setMessageSearchResults(prev=>prev.filter(item=>!(item.scope==="dm"&&item.otherUserId===userId)));clearUnread("dm:"+userId);},[clearDirectConversation]);
  const handleDeleteDirectConversation=useCallback((userId:string)=>{if(!deleteDirectConversation(userId)){setErrorBanner("Not connected. Please try again.");return;}setDmUsers(prev=>prev.filter(user=>user.id!==userId));clearUnread("dm:"+userId);if(activeDm?.id===userId){setActiveDm(null);setDmMessages([]);}},[deleteDirectConversation,activeDm]);
  const handleToggleDmBlock=useCallback((userId:string,isBlocked:boolean)=>{const blocked=!isBlocked;if(!window.confirm(blocked?"Block this user? They will no longer be able to start or send you direct messages.":"Unblock this user? Direct messaging will be available again."))return;if(!setDmBlocked(userId,blocked))setErrorBanner("Not connected. Please try again.");},[setDmBlocked]);
  const handleUnblockUser=useCallback((userId:string)=>handleToggleDmBlock(userId,true),[handleToggleDmBlock]);
  const handleMuteConversation=useCallback((scope:"dm"|"group",scopeId:string)=>{const key=scope+":"+scopeId;const muted=!mutedConversations.includes(key);if(muted)clearUnread(key);if(!setConversationMuted(scope,scopeId,muted))setErrorBanner("Not connected. Please try again.");},[mutedConversations,setConversationMuted]);
  const handleArchiveConversation=useCallback((scope:"dm"|"group",scopeId:string)=>{const key=scope+":"+scopeId;const archived=!archivedConversations.includes(key);if(!setConversationArchived(scope,scopeId,archived))setErrorBanner("Not connected. Please try again.");if(archived){clearUnread(key);if(scope==="dm"&&activeDm?.id===scopeId){setActiveDm(null);setDmMessages([]);}if(scope==="group"&&activeGroup?.id===scopeId){setActiveGroup(null);setGroupMessages([]);setGroupMembers([]);}}},[archivedConversations,setConversationArchived,activeDm,activeGroup]);
  const handleOpenGroup=useCallback((group:GroupSummary)=>{clearUnread(`group:${group.id}`);setDmTypingUsers([]);setGroupTypingUsers([]);setActiveGroup(group);setActiveDm(null);setGroupMessages([]);setGroupMembers([]);openGroup(group.id);requestGroupMembers(group.id);},[openGroup,requestGroupMembers]);
  const handleOpenMentionNotification=useCallback((item:GroupMentionNotification)=>{markGroupMentionNotificationRead(item.id);setGroupMentionNotifications(prev=>prev.filter(n=>n.id!==item.id));setPendingMentionJump(item.messageId);if(item.groupId.startsWith("workspace:")){const room=item.groupId.slice("workspace:".length) as RoomId;setActiveDm(null);setActiveGroup(null);if(currentRoom!==room)switchRoom(room);}else{const group=groups.find(g=>g.id===item.groupId);if(group)handleOpenGroup(group);}},[markGroupMentionNotificationRead,groups,handleOpenGroup,currentRoom,switchRoom]);
  const handleOpenStarredMessage=useCallback((item:{id:string;scope:"room"|"dm"|"group";scopeId:string;otherUserId?:string})=>{setShowStarredMessages(false);setPendingStarredJump({id:item.id,scope:item.scope});if(item.scope==="room"){setActiveDm(null);setActiveGroup(null);if(currentRoom!==item.scopeId)switchRoom(item.scopeId as RoomId);}else if(item.scope==="dm"){const user=dmUsers.find(u=>u.id===item.otherUserId);if(user)handleOpenDm(user);}else{const group=groups.find(g=>g.id===item.scopeId);if(group)handleOpenGroup(group);}},[currentRoom,switchRoom,dmUsers,groups,handleOpenDm,handleOpenGroup]);
  useEffect(()=>{if(!pendingStarredJump)return;const list=pendingStarredJump.scope==="room"?messages:pendingStarredJump.scope==="dm"?dmMessages:groupMessages;if(list.some(m=>m.id===pendingStarredJump.id)){const id=pendingStarredJump.id;window.setTimeout(()=>document.getElementById("nc-message-"+id)?.scrollIntoView({behavior:"smooth",block:"center"}),180);setPendingStarredJump(null);}},[pendingStarredJump,messages,dmMessages,groupMessages]);
  useEffect(()=>{if(!pendingMentionJump)return;const list=activeGroup?groupMessages:activeDm?dmMessages:messages;if(list.some(message=>message.id===pendingMentionJump)){const id=pendingMentionJump;window.setTimeout(()=>document.getElementById("nc-message-"+id)?.scrollIntoView({behavior:"smooth",block:"center"}),180);setPendingMentionJump(null);}},[pendingMentionJump,activeGroup,activeDm,groupMessages,dmMessages,messages]);
  const handleDeleteGroup=useCallback((group:GroupSummary)=>{if(!window.confirm(`Delete "${group.name}" and all its messages? This cannot be undone.`))return;if(!deleteGroup(group.id))setErrorBanner("Not connected. Please try again.");},[deleteGroup]);
  const handleInviteGroup=useCallback((group:GroupSummary)=>{const names=window.prompt("Enter usernames to invite, separated by commas:");if(!names)return;const selected=names.split(",").map(v=>v.trim().toLowerCase()).filter(Boolean);const memberIds=dmUsers.filter(u=>selected.includes(u.username.toLowerCase())).map(u=>u.id);const missing=selected.filter(n=>!dmUsers.some(u=>u.username.toLowerCase()===n));if(missing.length){setErrorBanner("Unknown usernames: "+missing.join(", "));return;}if(!memberIds.length){setErrorBanner("Enter at least one valid username.");return;}if(!inviteToGroup(group.id,memberIds))setErrorBanner("Not connected. Please try again.");},[dmUsers,inviteToGroup]);
  const handleRespondGroupInvitation=useCallback((invitation:GroupInvitation,accept:boolean)=>{if(!respondToGroupInvitation(invitation.id,accept))setErrorBanner("Not connected. Please try again.");},[respondToGroupInvitation]);
  const handleLeaveGroup=useCallback((group:GroupSummary)=>{if(!window.confirm(`Leave "${group.name}"?`))return;if(!leaveGroup(group.id))setErrorBanner("Not connected. Please try again.");},[leaveGroup]);
  const handleSetGroupMemberAdmin=useCallback((group:GroupSummary,member:GroupMember,isAdmin:boolean)=>{if(!window.confirm(`${isAdmin?"Promote":"Demote"} ${member.username} ${isAdmin?"to admin":"to regular member"} in "${group.name}"?`))return;if(!setGroupMemberAdmin(group.id,member.id,isAdmin))setErrorBanner("Not connected. Please try again.");},[setGroupMemberAdmin]);
  const handleRemoveGroupMember=useCallback((group:GroupSummary,member:GroupMember)=>{if(!window.confirm(`Remove ${member.username} from "${group.name}"?`))return;if(!removeGroupMember(group.id,member.id))setErrorBanner("Not connected. Please try again.");},[removeGroupMember]);
  const handleTransferGroup=useCallback((group:GroupSummary)=>{const username=window.prompt("Enter the username of an existing group member to make the new admin:")?.trim().toLowerCase();if(!username)return;const member=dmUsers.find(u=>u.username.toLowerCase()===username);if(!member){setErrorBanner("That username was not found.");return;}if(!window.confirm(`Transfer admin ownership of "${group.name}" to ${member.username}? You will remain an admin, but the new owner will control ownership.`))return;if(!transferGroupAdmin(group.id,member.id))setErrorBanner("Not connected. Please try again.");},[dmUsers,transferGroupAdmin]);
  const handleCreateGroup=useCallback(()=>{const name=window.prompt("Name your private group:")?.trim();if(!name)return;const names=window.prompt("Enter member usernames separated by commas (leave blank for just you):")??"";const selected=names.split(",").map(v=>v.trim().toLowerCase()).filter(Boolean);const memberIds=dmUsers.filter(u=>selected.includes(u.username.toLowerCase())).map(u=>u.id);const missing=selected.filter(n=>!dmUsers.some(u=>u.username.toLowerCase()===n));if(missing.length){setErrorBanner("Unknown usernames: "+missing.join(", "));return;}if(!createGroup(name,memberIds))setErrorBanner("Not connected. Please try again.");},[dmUsers,createGroup]);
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
    setMyUsername(null);setMyUserId(null);setUserProfile(null);setMessages([]);setUsers([]);setDmUsers([]);setActiveDm(null);setDmMessages([]);setGroups([]);setActiveGroup(null);setGroupMessages([]);setTypingUsers([]);
    setCurrentRoom("general");setShowMetrics(false);setPhase("join");
  },[logout]);

  const handleSend = useCallback((content:string,replyToId?:string|null)=>{
    const clientMsgId=genClientId();
    setMessages(prev=>[...prev,{id:clientMsgId,clientMsgId,isMine:true,userId:myUserId??"",username:myUsername??"",content,room:currentRoom,timestamp:new Date().toISOString(),replyToId:replyToId??null,deliveryStatus:"sending"}]);
    sendMessage(content,clientMsgId,replyToId);
  },[myUserId,myUsername,currentRoom,sendMessage]);
  const handleForwardMessage = useCallback((message:{content:string;username?:string;senderUsername?:string})=>{
    if(!myUserId||connState!=="connected"){setErrorBanner("Not connected. Please try again.");return;}
    setForwardingMessage(message);
    setForwardSearch("");
    setForwardTarget("");
  },[myUserId,connState]);
  const confirmForward = useCallback(()=>{
    if(!forwardingMessage||!forwardTarget||connState!=="connected")return;
    const originalSender=forwardingMessage.username||forwardingMessage.senderUsername||"Unknown";
    const forwardedContent="↪ Forwarded from "+originalSender+"\n"+forwardingMessage.content;
    const sent=forwardTarget.startsWith("dm:")
      ? sendDirectMessage(forwardTarget.slice(3),forwardedContent)
      : sendGroupMessage(forwardTarget.slice(6),forwardedContent);
    if(!sent){setErrorBanner("Could not forward message. Please try again.");return;}
    setForwardingMessage(null);
    setForwardTarget("");
    setForwardSearch("");
  },[forwardingMessage,forwardTarget,connState,sendDirectMessage,sendGroupMessage]);
  const handleReaction = useCallback((messageId:string,emoji:string)=>sendReaction(messageId,emoji),[sendReaction]);
  const handleEditRoomMessage = useCallback((message:ChatMessage)=>{const value=window.prompt("Edit your message:",message.content);if(value===null||!value.trim()||value.trim()===message.content)return;if(!editMessage("room",message.id,value.trim()))setErrorBanner("Not connected. Please try again.");},[editMessage]);
  const handleEditDirectMessage = useCallback((messageId:string,content:string)=>{if(!activeDm)return;if(!editMessage("dm",messageId,content,{conversationId:dmMessages.find(m=>m.id===messageId)?.conversationId}))setErrorBanner("Not connected. Please try again.");},[activeDm,dmMessages,editMessage]);
  const handleEditGroupMessage = useCallback((messageId:string,content:string)=>{if(!activeGroup)return;if(!editMessage("group",messageId,content,{groupId:activeGroup.id}))setErrorBanner("Not connected. Please try again.");},[activeGroup,editMessage]);
  const hideMessageForMe = useCallback((messageId:string)=>setHiddenMessageIds(prev=>prev.includes(messageId)?prev:[...prev,messageId]),[]);
  const handleDeleteRoomMessage = useCallback((message:ChatMessage,mode:"me"|"everyone")=>{if(mode==="me"){hideMessageForMe(message.id);return;}if(!deleteMessage("room",message.id))setErrorBanner("Could not delete for everyone. It may be older than 10 minutes or not your message.");},[deleteMessage,hideMessageForMe]);
  const handleDeleteDirectMessage = useCallback((messageId:string,mode:"me"|"everyone")=>{const m=dmMessages.find(item=>item.id===messageId);if(!m||!activeDm)return;if(mode==="me"){hideMessageForMe(messageId);return;}if(!deleteMessage("dm",messageId,{conversationId:m.conversationId}))setErrorBanner("Could not delete for everyone. It may be older than 10 minutes or not your message.");},[dmMessages,activeDm,deleteMessage,hideMessageForMe]);
  const handlePinRoomMessage = useCallback((message:ChatMessage)=>{if(!pinMessage("room",message.id,!message.pinned))setErrorBanner("Not connected. Please try again.");},[pinMessage]);
  const handlePinDirectMessage = useCallback((message:DirectMessage)=>{if(!pinMessage("dm",message.id,!message.pinned,{conversationId:message.conversationId}))setErrorBanner("Not connected. Please try again.");},[pinMessage]);
  const handlePinGroupMessage = useCallback((message:GroupMessage)=>{if(!activeGroup||!pinMessage("group",message.id,!message.pinned,{groupId:activeGroup.id}))setErrorBanner("Not connected. Please try again.");},[activeGroup,pinMessage]);
  const handleStarRoomMessage = useCallback((message:ChatMessage)=>{if(!starMessage("room",message.id,!message.starred))setErrorBanner("Not connected. Please try again.");},[starMessage]);
  const handleStarDirectMessage = useCallback((message:DirectMessage)=>{if(!starMessage("dm",message.id,!message.starred,{conversationId:message.conversationId}))setErrorBanner("Not connected. Please try again.");},[starMessage]);
  const handleStarGroupMessage = useCallback((message:GroupMessage)=>{if(!activeGroup||!starMessage("group",message.id,!message.starred,{groupId:activeGroup.id}))setErrorBanner("Not connected. Please try again.");},[activeGroup,starMessage]);
  const handleDeleteGroupMessage = useCallback((messageId:string,mode:"me"|"everyone")=>{if(!activeGroup)return;if(mode==="me"){hideMessageForMe(messageId);return;}if(!deleteMessage("group",messageId,{groupId:activeGroup.id}))setErrorBanner("Could not delete for everyone. It may be older than 10 minutes or not your message.");},[activeGroup,deleteMessage,hideMessageForMe]);
  const handleRoomSwitch = useCallback((room:RoomId)=>{clearUnread(`room:${room}`);setDmTypingUsers([]);setGroupTypingUsers([]);setActiveDm(null);setActiveGroup(null);if(room!==currentRoom)switchRoom(room);},[currentRoom,switchRoom]);
  const handleTyping = useCallback((isTyping:boolean)=>sendTyping(isTyping),[sendTyping]);

  const handleViewProfile=(userId:string)=>{if(userId===myUserId){if(userProfile)setViewedProfile(userProfile);return;}setViewedProfile(null);if(!viewUserProfile(userId))setErrorBanner("Not connected. Please try again.");};
  const handleSaveProfile=()=>{if(!updateUserProfile(profileDraft.displayName.trim(),profileDraft.bio.trim(),profileDraft.status.trim(),avatarDraft))setErrorBanner("Not connected. Please try again.");else setShowProfileEditor(false);};
  const handleAvatarFile=(file?:File)=>{if(!file)return;if(!["image/jpeg","image/png","image/webp"].includes(file.type)){setErrorBanner("Choose a JPG, PNG, or WebP image.");return;}const reader=new FileReader();reader.onload=()=>{const image=new Image();image.onload=()=>{const canvas=document.createElement("canvas");const scale=Math.min(1,512/Math.max(image.width,image.height));canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));const context=canvas.getContext("2d");if(!context){setErrorBanner("Could not process this image.");return;}context.drawImage(image,0,0,canvas.width,canvas.height);let data=canvas.toDataURL("image/jpeg",0.78);if(data.length>390000)data=canvas.toDataURL("image/jpeg",0.58);if(data.length>400000){setErrorBanner("Image is too large after compression. Choose another photo.");return;}setAvatarDraft(data);setSelectedAvatarId("custom");};image.onerror=()=>setErrorBanner("Could not read this image.");image.src=String(reader.result);};reader.onerror=()=>setErrorBanner("Could not read this image.");reader.readAsDataURL(file);};

  if(phase==="join")return <JoinScreen rooms={rooms} onJoin={handleJoin} connState={connState}/>;

  return <div className="nc-app">
    <div className="nc-sidebar-wrap">
      <Sidebar profile={userProfile} onViewProfile={handleViewProfile} onEditProfile={()=>{setProfileDraft({displayName:userProfile?.displayName||myUsername||"",bio:userProfile?.bio||"",status:userProfile?.status||""});setAvatarDraft(userProfile?.avatarDataUrl||"");setSelectedAvatarId(userProfile?.avatarDataUrl?"custom":"");setAvatarCategory("All");setShowProfileEditor(true);}} rooms={rooms} currentRoom={currentRoom} onRoomSwitch={handleRoomSwitch} users={users} metrics={metrics} connState={connState} rtt={rtt} onLogout={handleLogout} currentUserId={myUserId} dmUsers={dmUsers} blockedUsers={blockedUsers} onUnblockUser={handleUnblockUser} activeDmId={activeDm?.id??null} onOpenDm={handleOpenDm} groups={groups} unreadCounts={unreadCounts} mutedConversations={mutedConversations} onMuteConversation={handleMuteConversation} archivedConversations={archivedConversations} onArchiveConversation={handleArchiveConversation} onDeleteDm={handleDeleteDirectConversation} invitations={groupInvitations} mentionNotifications={groupMentionNotifications} onOpenMentionNotification={handleOpenMentionNotification} onRespondInvitation={handleRespondGroupInvitation} activeGroupId={activeGroup?.id??null} onOpenGroup={handleOpenGroup} onCreateGroup={handleCreateGroup}/>
    </div>
    {mobileSidebar&&<div className="nc-mobile-overlay" onClick={()=>setMobileSidebar(false)}>
      <div onClick={e=>e.stopPropagation()}>
        <Sidebar profile={userProfile} onViewProfile={handleViewProfile} onEditProfile={()=>{setProfileDraft({displayName:userProfile?.displayName||myUsername||"",bio:userProfile?.bio||"",status:userProfile?.status||""});setAvatarDraft(userProfile?.avatarDataUrl||"");setShowProfileEditor(true);}} rooms={rooms} currentRoom={currentRoom} onRoomSwitch={room=>{handleRoomSwitch(room);setMobileSidebar(false);}} users={users} metrics={metrics} connState={connState} rtt={rtt} onMobileClose={()=>setMobileSidebar(false)} onLogout={handleLogout} currentUserId={myUserId} dmUsers={dmUsers} blockedUsers={blockedUsers} onUnblockUser={handleUnblockUser} activeDmId={activeDm?.id??null} onOpenDm={handleOpenDm} groups={groups} unreadCounts={unreadCounts} mutedConversations={mutedConversations} onMuteConversation={handleMuteConversation} archivedConversations={archivedConversations} onArchiveConversation={handleArchiveConversation} onDeleteDm={handleDeleteDirectConversation} invitations={groupInvitations} mentionNotifications={groupMentionNotifications} onOpenMentionNotification={handleOpenMentionNotification} onRespondInvitation={handleRespondGroupInvitation} activeGroupId={activeGroup?.id??null} onOpenGroup={handleOpenGroup} onCreateGroup={handleCreateGroup}/>
      </div>
    </div>}
    {errorBanner&&<div className="nc-error-toast" role="alert">{errorBanner}</div>}
    {viewedProfile&&<div role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setViewedProfile(null);}} style={{position:"fixed",inset:0,zIndex:2200,display:"grid",placeItems:"center",padding:18,background:"rgba(0,0,0,.65)"}}><section role="dialog" aria-modal="true" aria-labelledby="nc-view-profile-title" style={{width:"min(390px,100%)",padding:24,borderRadius:18,background:"var(--surface-raised,#171725)",color:"var(--text,#f4f2ff)",border:"1px solid var(--border-strong,rgba(188,178,255,.22))",boxShadow:"0 24px 80px rgba(0,0,0,.45)",textAlign:"center"}}><button type="button" onClick={()=>setViewedProfile(null)} aria-label="Close profile" style={{float:"right",border:0,background:"transparent",color:"inherit",fontSize:24,cursor:"pointer"}}>×</button><div style={{display:"flex",justifyContent:"center",margin:"10px auto 12px"}}><Avatar username={viewedProfile.displayName||viewedProfile.username} size={84} avatarDataUrl={viewedProfile.avatarDataUrl}/></div><h2 id="nc-view-profile-title" style={{margin:"0 0 4px",fontSize:21}}>{viewedProfile.displayName}</h2><div style={{fontSize:12,opacity:.6,marginBottom:14}}>@{viewedProfile.username}</div>{viewedProfile.status&&<div style={{padding:"9px 12px",borderRadius:10,background:"var(--panel)",fontSize:13,marginBottom:12}}>{viewedProfile.status}</div>}<p style={{fontSize:13,lineHeight:1.6,whiteSpace:"pre-wrap",overflowWrap:"anywhere",opacity:viewedProfile.bio?1:.5}}>{viewedProfile.bio||"No bio added yet."}</p><button type="button" className="nc-back-btn" onClick={()=>setViewedProfile(null)} style={{marginTop:10}}>Close</button></section></div>}{showProfileEditor&&<div role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShowProfileEditor(false);}} style={{position:"fixed",inset:0,zIndex:2100,display:"grid",placeItems:"center",padding:18,overflowY:"auto",background:"rgba(0,0,0,.65)"}}><section role="dialog" aria-modal="true" aria-labelledby="nc-profile-title" style={{width:"min(460px,100%)",maxHeight:"calc(100dvh - 36px)",boxSizing:"border-box",overflowY:"auto",overscrollBehavior:"contain",padding:22,borderRadius:18,background:"var(--surface-raised,#171725)",color:"var(--text,#f4f2ff)",border:"1px solid var(--border-strong,rgba(188,178,255,.22))",boxShadow:"0 24px 80px rgba(0,0,0,.45)"}}><div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:16}}><div><h2 id="nc-profile-title" style={{margin:0,fontSize:20}}>Your profile</h2><div style={{fontSize:11,opacity:.6,marginTop:4}}>Personalize how you appear on NexusChat</div></div><button type="button" onClick={()=>setShowProfileEditor(false)} aria-label="Close profile editor" style={{border:0,background:"transparent",color:"inherit",fontSize:24,cursor:"pointer"}}>×</button></div><div style={{fontSize:11,opacity:.6,marginBottom:14}}>Username · @{myUsername}</div><div style={{display:"flex",alignItems:"center",gap:14,marginBottom:16}}><Avatar username={profileDraft.displayName||myUsername||"You"} size={76} avatarDataUrl={avatarDraft}/><div style={{display:"flex",flexDirection:"column",gap:7,flex:1}}><label htmlFor="nc-avatar-upload" className="nc-back-btn" style={{cursor:"pointer",textAlign:"center"}}>📷 Upload photo</label><input id="nc-avatar-upload" type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>handleAvatarFile(e.target.files?.[0])} style={{display:"none"}}/><button type="button" className="nc-back-btn" onClick={()=>{setAvatarDraft("");setSelectedAvatarId("");}} disabled={!avatarDraft}>Remove current avatar</button><span style={{fontSize:10,opacity:.55}}>JPG, PNG or WebP · automatically resized</span></div></div><div style={{marginBottom:18,padding:12,borderRadius:12,border:"1px solid var(--border)",background:"var(--panel,rgba(0,0,0,.12))"}}><div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,marginBottom:10}}><div><strong style={{fontSize:13}}>🎨 Choose an avatar</strong><div style={{fontSize:10,opacity:.6,marginTop:3}}>Pick a character or use a random one</div></div><button type="button" className="nc-back-btn" onClick={()=>{const p=AVATAR_PRESETS[Math.floor(Math.random()*AVATAR_PRESETS.length)];setAvatarDraft(createPresetAvatarDataUrl(p.emoji,p.bg));setSelectedAvatarId(p.id);}}>🎲 Random</button></div><div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:10}}>{["All","Animals","Nature","Space","Expressions","Food"].map(category=><button key={category} type="button" onClick={()=>setAvatarCategory(category)} aria-pressed={avatarCategory===category} style={{border:"1px solid "+(avatarCategory===category?"var(--accent)":"var(--border)"),borderRadius:20,padding:"5px 9px",fontSize:10,background:avatarCategory===category?"var(--accent)":"transparent",color:avatarCategory===category?"#fff":"inherit",cursor:"pointer"}}>{category}</button>)}</div><div style={{display:"grid",gridTemplateColumns:"repeat(5,minmax(0,1fr))",gap:8}}>{AVATAR_PRESETS.filter(p=>avatarCategory==="All"||p.category===avatarCategory).map(p=><button key={p.id} type="button" onClick={()=>{setAvatarDraft(createPresetAvatarDataUrl(p.emoji,p.bg));setSelectedAvatarId(p.id);}} aria-label={"Choose "+p.category+" avatar "+p.emoji} aria-pressed={selectedAvatarId===p.id} title={p.category+" avatar"} style={{aspectRatio:"1",borderRadius:12,border:"2px solid "+(selectedAvatarId===p.id?"var(--accent)":"transparent"),background:p.bg,fontSize:27,cursor:"pointer",boxShadow:selectedAvatarId===p.id?"0 0 0 2px var(--accent)":"none"}}>{p.emoji}</button>)}</div></div><label style={{display:"block",fontSize:11,fontWeight:700,marginBottom:6}}>DISPLAY NAME</label><input maxLength={40} value={profileDraft.displayName} onChange={e=>setProfileDraft(p=>({...p,displayName:e.target.value}))} placeholder="How should people call you?" style={{width:"100%",boxSizing:"border-box",padding:12,marginBottom:14,borderRadius:10,border:"1px solid var(--border-strong)",background:"var(--panel,rgba(0,0,0,.16))",color:"inherit"}}/><label style={{display:"block",fontSize:11,fontWeight:700,marginBottom:6}}>BIO <span style={{fontWeight:400,opacity:.5}}>({profileDraft.bio.length}/160)</span></label><textarea maxLength={160} rows={3} value={profileDraft.bio} onChange={e=>setProfileDraft(p=>({...p,bio:e.target.value}))} placeholder="A little about you…" style={{width:"100%",boxSizing:"border-box",padding:12,marginBottom:14,resize:"vertical",borderRadius:10,border:"1px solid var(--border-strong)",background:"var(--panel,rgba(0,0,0,.16))",color:"inherit"}}/><label style={{display:"block",fontSize:11,fontWeight:700,marginBottom:6}}>STATUS <span style={{fontWeight:400,opacity:.5}}>({profileDraft.status.length}/60)</span></label><input maxLength={60} value={profileDraft.status} onChange={e=>setProfileDraft(p=>({...p,status:e.target.value}))} placeholder="What are you up to?" style={{width:"100%",boxSizing:"border-box",padding:12,marginBottom:18,borderRadius:10,border:"1px solid var(--border-strong)",background:"var(--panel,rgba(0,0,0,.16))",color:"inherit"}}/><div style={{display:"flex",justifyContent:"flex-end",gap:9}}><button type="button" onClick={()=>setShowProfileEditor(false)} className="nc-back-btn">Cancel</button><button type="button" onClick={handleSaveProfile} disabled={!profileDraft.displayName.trim()} className="nc-primary-btn" style={{width:"auto",margin:0,padding:"10px 18px"}}>Save profile</button></div></section></div>}
    {forwardingMessage&&<div role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setForwardingMessage(null);}} style={{position:"fixed",inset:0,zIndex:2000,display:"grid",placeItems:"center",padding:18,background:"rgba(0,0,0,.62)"}}>
      <section role="dialog" aria-modal="true" aria-labelledby="nc-forward-title" style={{width:"min(460px,100%)",maxHeight:"min(680px,90vh)",display:"flex",flexDirection:"column",borderRadius:18,overflow:"hidden",background:"var(--surface-raised,#171725)",color:"var(--text,#f4f2ff)",border:"1px solid var(--border-strong,rgba(188,178,255,.22))",boxShadow:"0 24px 80px rgba(0,0,0,.45)"}}>
        <header style={{padding:"18px 20px",borderBottom:"1px solid var(--border,rgba(255,255,255,.1))",display:"flex",alignItems:"center",justifyContent:"space-between"}}>
          <div><h2 id="nc-forward-title" style={{margin:0,fontSize:18}}>Forward message</h2><div style={{fontSize:12,opacity:.65,marginTop:4}}>Choose a person or group</div></div>
          <button type="button" onClick={()=>setForwardingMessage(null)} aria-label="Close forward dialog" style={{border:0,background:"transparent",color:"inherit",fontSize:24,cursor:"pointer"}}>×</button>
        </header>
        <div style={{padding:"14px 18px 8px"}}><div style={{fontSize:11,fontWeight:700,letterSpacing:".08em",textTransform:"uppercase",opacity:.6,marginBottom:7}}>Message preview</div><div style={{padding:11,borderRadius:10,background:"var(--panel,rgba(121,85,245,.1))",fontSize:13,maxHeight:76,overflow:"hidden",whiteSpace:"pre-wrap"}}>{forwardingMessage.content}</div></div>
        <div style={{padding:"8px 18px"}}><input autoFocus value={forwardSearch} onChange={e=>setForwardSearch(e.target.value)} placeholder="Search people or groups…" aria-label="Search forwarding recipients" style={{width:"100%",boxSizing:"border-box",padding:"11px 13px",borderRadius:10,border:"1px solid var(--border-strong,rgba(188,178,255,.22))",background:"var(--panel,rgba(0,0,0,.16))",color:"inherit",outline:"none"}}/></div>
        <div style={{padding:"4px 18px 14px",overflowY:"auto",minHeight:100}}>
          <div style={{fontSize:11,fontWeight:700,letterSpacing:".08em",textTransform:"uppercase",opacity:.6,padding:"7px 2px"}}>Direct messages</div>
          {dmUsers.filter(u=>u.id!==myUserId&&u.username.toLowerCase().includes(forwardSearch.trim().toLowerCase())).map(u=>{const key="dm:"+u.id;const selected=forwardTarget===key;return <button key={key} type="button" onClick={()=>setForwardTarget(key)} style={{display:"flex",width:"100%",alignItems:"center",gap:10,padding:"10px 12px",marginBottom:4,textAlign:"left",borderRadius:10,border:selected?"1px solid var(--accent,#a98dff)":"1px solid transparent",background:selected?"rgba(121,85,245,.18)":"transparent",color:"inherit",cursor:"pointer"}}><span style={{width:32,height:32,borderRadius:"50%",display:"grid",placeItems:"center",background:"rgba(121,85,245,.2)"}}>{u.username.slice(0,1).toUpperCase()}</span><span style={{flex:1}}>{u.username}</span><span aria-hidden="true">{selected?"●":"○"}</span></button>})}
          {!dmUsers.some(u=>u.id!==myUserId&&u.username.toLowerCase().includes(forwardSearch.trim().toLowerCase()))&&<div style={{fontSize:12,opacity:.55,padding:"6px 2px"}}>No matching contacts.</div>}
          <div style={{fontSize:11,fontWeight:700,letterSpacing:".08em",textTransform:"uppercase",opacity:.6,padding:"12px 2px 7px"}}>Groups</div>
          {groups.filter(g=>g.name.toLowerCase().includes(forwardSearch.trim().toLowerCase())).map(g=>{const key="group:"+g.id;const selected=forwardTarget===key;return <button key={key} type="button" onClick={()=>setForwardTarget(key)} style={{display:"flex",width:"100%",alignItems:"center",gap:10,padding:"10px 12px",marginBottom:4,textAlign:"left",borderRadius:10,border:selected?"1px solid var(--accent,#a98dff)":"1px solid transparent",background:selected?"rgba(121,85,245,.18)":"transparent",color:"inherit",cursor:"pointer"}}><span style={{width:32,height:32,borderRadius:10,display:"grid",placeItems:"center",background:"rgba(121,85,245,.2)"}}>G</span><span style={{flex:1}}>{g.name}</span><span aria-hidden="true">{selected?"●":"○"}</span></button>})}
          {!groups.some(g=>g.name.toLowerCase().includes(forwardSearch.trim().toLowerCase()))&&<div style={{fontSize:12,opacity:.55,padding:"6px 2px"}}>No matching groups.</div>}
        </div>
        <footer style={{display:"flex",justifyContent:"flex-end",gap:9,padding:"14px 18px",borderTop:"1px solid var(--border,rgba(255,255,255,.1))"}}>
          <button type="button" onClick={()=>setForwardingMessage(null)} style={{padding:"10px 16px",borderRadius:10,border:"1px solid var(--border-strong,rgba(188,178,255,.22))",background:"transparent",color:"inherit",cursor:"pointer"}}>Cancel</button>
          <button type="button" onClick={confirmForward} disabled={!forwardTarget||connState!=="connected"} style={{padding:"10px 18px",borderRadius:10,border:0,background:"var(--accent,#7955f5)",color:"#fff",fontWeight:700,cursor:forwardTarget?"pointer":"not-allowed",opacity:forwardTarget?1:.5}}>➦ Forward</button>
        </footer>
      </section>
    </div>}
    {showMessageSearch&&<div role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShowMessageSearch(false);}} style={{position:"fixed",inset:0,zIndex:2200,display:"grid",placeItems:"center",padding:18,background:"rgba(0,0,0,.62)"}}><section role="dialog" aria-modal="true" aria-labelledby="nc-search-title" style={{width:"min(620px,100%)",maxHeight:"min(720px,88vh)",display:"flex",flexDirection:"column",borderRadius:18,overflow:"hidden",background:"var(--surface-raised,#171725)",color:"var(--text,#f4f2ff)",border:"1px solid var(--border-strong,rgba(188,178,255,.22))",boxShadow:"0 24px 80px rgba(0,0,0,.45)"}}><header style={{padding:"17px 20px",borderBottom:"1px solid var(--border,rgba(255,255,255,.1))",display:"flex",alignItems:"center",justifyContent:"space-between"}}><div><h2 id="nc-search-title" style={{margin:0,fontSize:18}}>🔍 Search Messages</h2><div style={{fontSize:12,opacity:.65,marginTop:4}}>Search all accessible message history across Workspace, DMs and Groups</div></div><button type="button" onClick={()=>setShowMessageSearch(false)} aria-label="Close search" style={{border:0,background:"transparent",color:"inherit",fontSize:24,cursor:"pointer"}}>×</button></header><div style={{padding:14}}><input autoFocus value={messageSearchQuery} onChange={e=>{const value=e.target.value;setMessageSearchQuery(value);if(value.trim().length>=2)searchMessages(value.trim());else setMessageSearchResults([]);}} placeholder="Search message text…" aria-label="Search message text" style={{width:"100%",boxSizing:"border-box",padding:"12px 14px",borderRadius:10,border:"1px solid var(--border-strong,rgba(188,178,255,.22))",background:"var(--panel,rgba(0,0,0,.16))",color:"inherit",outline:"none"}}/></div><div style={{padding:"0 14px 14px",overflowY:"auto"}}>{messageSearchQuery.trim().length<2?<div style={{padding:24,textAlign:"center",opacity:.6}}>Enter at least 2 characters to search all your messages.</div>:messageSearchResults.length===0?<div style={{padding:24,textAlign:"center",opacity:.6}}>No matching messages found.</div>:messageSearchResults.map(item=><button key={item.scope+":"+item.id} type="button" onClick={()=>{setShowMessageSearch(false);if(item.scope==="room"){setActiveDm(null);setActiveGroup(null);if(currentRoom!==item.scopeId)switchRoom(item.scopeId as RoomId);}else if(item.scope==="dm"){const user=dmUsers.find(u=>u.id===item.otherUserId);if(user)handleOpenDm(user);}else{const group=groups.find(g=>g.id===item.scopeId);if(group)handleOpenGroup(group);} }} style={{display:"block",width:"100%",textAlign:"left",padding:"12px 14px",marginBottom:8,borderRadius:12,border:"1px solid var(--border,rgba(255,255,255,.1))",background:"var(--panel,rgba(121,85,245,.08))",color:"inherit",cursor:"pointer"}}><div style={{display:"flex",gap:8,fontSize:12,opacity:.7,marginBottom:6}}><strong>{item.contextName}</strong><span>· {item.senderUsername}</span><span style={{marginLeft:"auto"}}>{new Date(item.timestamp).toLocaleString()}</span></div><div style={{fontSize:13,whiteSpace:"pre-wrap"}}>{messagePreview(item.content)}</div><div style={{fontSize:11,color:"var(--accent,#a98dff)",marginTop:7}}>Open conversation →</div></button>)}</div></section></div>}
    {showStarredMessages&&<div role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShowStarredMessages(false);}} style={{position:"fixed",inset:0,zIndex:2100,display:"grid",placeItems:"center",padding:18,background:"rgba(0,0,0,.62)"}}><section role="dialog" aria-modal="true" aria-labelledby="nc-starred-title" style={{width:"min(560px,100%)",maxHeight:"min(720px,88vh)",display:"flex",flexDirection:"column",borderRadius:18,overflow:"hidden",background:"var(--surface-raised,#171725)",color:"var(--text,#f4f2ff)",border:"1px solid var(--border-strong,rgba(188,178,255,.22))",boxShadow:"0 24px 80px rgba(0,0,0,.45)"}}><header style={{padding:"17px 20px",borderBottom:"1px solid var(--border,rgba(255,255,255,.1))",display:"flex",alignItems:"center",justifyContent:"space-between"}}><div><h2 id="nc-starred-title" style={{margin:0,fontSize:18}}>⭐ Starred Messages</h2><div style={{fontSize:12,opacity:.65,marginTop:4}}>Your saved messages across chats</div></div><button type="button" onClick={()=>setShowStarredMessages(false)} aria-label="Close starred messages" style={{border:0,background:"transparent",color:"inherit",fontSize:24,cursor:"pointer"}}>×</button></header><div style={{padding:12,overflowY:"auto"}}>{starredMessages.filter(m=>!hiddenMessageIds.includes(m.id)).length===0?<div style={{padding:"34px 16px",textAlign:"center",opacity:.65}}>No starred messages yet. Star a message to save it here.</div>:starredMessages.filter(m=>!hiddenMessageIds.includes(m.id)).map(item=><button key={item.scope+":"+item.id} type="button" onClick={()=>handleOpenStarredMessage(item)} style={{display:"block",width:"100%",textAlign:"left",padding:"12px 14px",marginBottom:8,borderRadius:12,border:"1px solid var(--border,rgba(255,255,255,.1))",background:"var(--panel,rgba(121,85,245,.08))",color:"inherit",cursor:"pointer"}}><div style={{display:"flex",alignItems:"center",gap:8,fontSize:12,opacity:.7,marginBottom:6}}><strong>{item.contextName}</strong><span>·</span><span>{item.scope==="room"?"Workspace":item.scope==="dm"?"Direct message":"Group"}</span><span style={{marginLeft:"auto"}}>{new Date(item.timestamp).toLocaleDateString()}</span></div><div style={{fontSize:13,marginBottom:5}}><strong>{item.senderUsername}: </strong>{messagePreview(item.content)}</div><div style={{fontSize:11,color:"var(--accent,#a98dff)"}}>Open original message →</div></button>)}</div></section></div>}
    <main className="nc-main">
      {showMetrics?<MetricsDashboard metrics={metrics} onBack={()=>setShowMetrics(false)}/>:activeGroup?<GroupChatWindow group={activeGroup} messages={groupMessages.filter(m=>!hiddenMessageIds.includes(m.id))} typingUsers={groupTypingUsers} onTyping={handleTyping} myId={myUserId} connState={connState} theme={theme} onToggleTheme={()=>setTheme(v=>v==="dark"?"light":"dark")} onSend={(content,replyToId)=>sendGroupMessage(activeGroup.id,content,replyToId)} onEdit={handleEditGroupMessage} onDeleteMessage={handleDeleteGroupMessage} onPinMessage={handlePinGroupMessage} onStarMessage={handleStarGroupMessage} onForward={handleForwardMessage} onReact={(messageId,emoji)=>sendGroupReaction(activeGroup.id,messageId,emoji)} onBack={()=>setActiveGroup(null)} onDelete={()=>handleDeleteGroup(activeGroup)} onInvite={()=>handleInviteGroup(activeGroup)} onLeave={()=>handleLeaveGroup(activeGroup)} onTransfer={()=>handleTransferGroup(activeGroup)} onRemoveMember={member=>handleRemoveGroupMember(activeGroup,member)} onSetAdmin={member=>handleSetGroupMemberAdmin(activeGroup,member,true)} onSetMember={member=>handleSetGroupMemberAdmin(activeGroup,member,false)} members={groupMembers} onShowMembers={()=>requestGroupMembers(activeGroup.id)} onShowStarred={()=>{setShowStarredMessages(true);requestStarredMessages();}} onSearch={()=>{setMessageSearchQuery("");setShowMessageSearch(true);}} onViewProfile={handleViewProfile} muted={mutedConversations.includes("group:"+activeGroup.id)} onToggleMute={()=>handleMuteConversation("group",activeGroup.id)}/>:activeDm?<DirectMessageWindow user={activeDm} mentionUsers={dmUsers} messages={dmMessages.filter(m=>!hiddenMessageIds.includes(m.id))} typingUsers={dmTypingUsers} onTyping={handleTyping} myId={myUserId} connState={connState} theme={theme} onToggleTheme={()=>setTheme(v=>v==="dark"?"light":"dark")} onSend={(content,replyToId)=>sendDirectMessage(activeDm.id,content,replyToId)} onEdit={handleEditDirectMessage} onDeleteMessage={handleDeleteDirectMessage} onPinMessage={handlePinDirectMessage} onStarMessage={handleStarDirectMessage} onForward={handleForwardMessage} onReact={sendDmReaction} onBackToRoom={()=>setActiveDm(null)} onShowStarred={()=>{setShowStarredMessages(true);requestStarredMessages();}} onSearch={()=>{setMessageSearchQuery("");setShowMessageSearch(true);}} onViewProfile={handleViewProfile} isBlocked={blockedUsers.some(u=>u.id===activeDm.id)} blockedByUser={activeDmBlockedBy} onBlock={()=>handleToggleDmBlock(activeDm.id,blockedUsers.some(u=>u.id===activeDm.id))} muted={mutedConversations.includes("dm:"+activeDm.id)} onToggleMute={()=>handleMuteConversation("dm",activeDm.id)} onClearChat={()=>handleClearDirectConversation(activeDm.id)} onDeleteConversation={()=>handleDeleteDirectConversation(activeDm.id)}/>:<ChatWindow mentionUsers={dmUsers} userAvatars={Object.fromEntries(users.map(u=>[u.id,u.avatarDataUrl||""]))} messages={messages.filter(m=>!hiddenMessageIds.includes(m.id))} myId={myUserId} currentRoom={currentRoom} typingUsers={typingUsers} onSend={handleSend} onEdit={handleEditRoomMessage} onDeleteMessage={handleDeleteRoomMessage} onPinMessage={handlePinRoomMessage} onStarMessage={handleStarRoomMessage} onForward={handleForwardMessage} onTyping={handleTyping} onReaction={handleReaction} connState={connState} onMenuOpen={()=>setMobileSidebar(true)} theme={theme} onToggleTheme={()=>setTheme(v=>v==="dark"?"light":"dark")} onShowStarred={()=>{setShowStarredMessages(true);requestStarredMessages();}} onSearch={()=>{setMessageSearchQuery("");setShowMessageSearch(true);}}/>}
    </main>
    <button className="nc-header-action" onClick={()=>setShowMetrics(v=>!v)} title={showMetrics?"Back to chat":"View performance dashboard"} aria-label={showMetrics?"Back to chat":"View performance dashboard"} style={{position:"fixed",right:25,bottom:25,zIndex:60,width:44,height:44,borderRadius:14,background:"linear-gradient(145deg,#a98dff,#7955f5)",color:"#fff",border:"1px solid rgba(255,255,255,.2)",boxShadow:"0 8px 25px rgba(121,85,245,.32)"}}>
      {showMetrics?"✦":"⌁"}
    </button>
  </div>;
}
