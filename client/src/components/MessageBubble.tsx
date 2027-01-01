import { useState } from "react";
import { parseForwardedMessage } from "../utils/forwardedMessage";
import { Avatar } from "./Avatar";
import { MessageDeleteDialog } from "./MessageDeleteDialog";
import { formatTime, shouldGroup } from "../utils/helpers";
import { MessageContent } from "./ImageAttachment";
import type { ChatMessage, DeliveryStatus } from "../types";

const DELIVERY_MAP:Record<DeliveryStatus,{icon:string;color:string}> = {
  sending:{icon:"◌",color:"#999999"},sent:{icon:"✓",color:"#999999"},
  delivered:{icon:"✓✓",color:"#999999"},read:{icon:"✓✓",color:"#22c55e"},failed:{icon:"!",color:"#ff7185"}
};
const REACTION_CHOICES = ["👍","❤️","😂","🎉","😮","😢"];
function DeliveryBadge({status}:{status?:DeliveryStatus}) {
  const value = status ? DELIVERY_MAP[status] : undefined;
  return value ? <span className="nc-delivery" style={{color:value.color}}>{value.icon}</span> : null;
}
interface MessageBubbleProps {message:ChatMessage;avatarDataUrl?:string;prevMessage?:ChatMessage;myId:string|null;onReaction:(messageId:string,emoji:string)=>void;onReply:(message:ChatMessage)=>void;onEdit:(message:ChatMessage)=>void;onDelete:(message:ChatMessage,mode:"me"|"everyone")=>void;onPin:(message:ChatMessage)=>void;onStar:(message:ChatMessage)=>void;onForward:(message:ChatMessage)=>void;now:number;}
export function MessageBubble({message,avatarDataUrl,prevMessage,myId,onReaction,onReply,onEdit,onDelete,onPin,onStar,onForward,now}:MessageBubbleProps) {
  const [showDeleteDialog,setShowDeleteDialog]=useState(false);
  if(message.type==="system") return <div className="nc-system-message">{message.content}</div>;
  const isMine = Boolean(message.userId===myId || message.isMine);
  const grouped = shouldGroup(prevMessage,message);
  const reactions = message.reactions || [];
  const trimmedContent = message.content.trim();
  const emojiPattern = /^(?:\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\p{Emoji_Modifier})?)*|\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3)$/u;
  const Segmenter = (Intl as unknown as { Segmenter: new (locales?: string | string[], options?: { granularity: "grapheme" }) => { segment: (value: string) => Iterable<unknown> } }).Segmenter;
  const graphemeCount = typeof Segmenter === "function"
    ? Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(trimmedContent)).length
    : Array.from(trimmedContent).length;
  const isEmojiOnly = graphemeCount === 1 && emojiPattern.test(trimmedContent);
  const counts = REACTION_CHOICES.map(emoji=>({
    emoji,
    users:reactions.filter(reaction=>reaction.emoji===emoji),
  })).filter(item=>item.users.length>0);
  return <div className={`nc-message ${isMine?"mine":""} ${grouped?"grouped":""}`}>
    <div className="nc-message-avatar">{!isMine&&!grouped&&<Avatar username={message.username} size={32} avatarDataUrl={message.avatarDataUrl || avatarDataUrl}/>}</div>
    <div className="nc-message-body">
      {!grouped&&<div className="nc-message-meta"><span className="nc-message-author">{isMine?"You":message.username}</span><span className="nc-message-time">{formatTime(message.timestamp)}</span></div>}
      {message.deleted?<div className="nc-message-bubble" style={{fontStyle:"italic",opacity:.65}}>This message was deleted</div>:<>{message.replyToId&&<div className="nc-reply-reference">↪ Replying to a message</div>}{message.edited&&<span style={{fontSize:11,opacity:.65,marginLeft:6}}>(edited)</span>}{(()=>{const forwarded=parseForwardedMessage(message.content);return forwarded?<><div style={{fontSize:11,fontWeight:700,opacity:.7,margin:"4px 6px"}}>➦ Forwarded from {forwarded.sender}</div><div className="nc-message-bubble" style={{whiteSpace:"pre-wrap"}}><MessageContent content={forwarded.content}/></div></>:<div className={`nc-message-bubble ${isEmojiOnly ? "nc-emoji-only" : ""}`} style={isEmojiOnly ? {fontSize:"2.6rem",lineHeight:1.25,background:"transparent",padding:"2px 4px",boxShadow:"none"} : undefined}><MessageContent content={message.content}/></div>;})()}<div style={{display:"flex",gap:8,alignItems:"center"}}>{message.pinned&&<span title="Pinned message" style={{fontSize:11,opacity:.8}}>📌 Pinned</span>}<button type="button" className="nc-reply-action" onClick={()=>onPin(message)} aria-label={message.pinned?"Unpin message":"Pin message"} title={message.pinned?"Unpin message":"Pin message"}>{message.pinned?"📌 Unpin":"📌 Pin"}</button><button type="button" className="nc-reply-action" onClick={()=>onStar(message)} aria-label={message.starred?"Unstar message":"Star message"} title={message.starred?"Remove from starred messages":"Save message"}>{message.starred?"⭐ Starred":"☆ Star"}</button><button type="button" className="nc-reply-action" onClick={()=>onReply(message)} aria-label="Reply to message">↩ Reply</button><button type="button" className="nc-reply-action" onClick={()=>onForward(message)} aria-label="Forward message" title="Forward message">➦ Forward</button>{isMine&&now-new Date(message.timestamp).getTime()<10*60*1000&&now>=new Date(message.timestamp).getTime()&&<button type="button" className="nc-reply-action" onClick={()=>onEdit(message)} aria-label="Edit message">✎ Edit</button>}<button type="button" className="nc-reply-action" onClick={()=>setShowDeleteDialog(true)} aria-label="Delete message" title="Delete message">🗑</button>{showDeleteDialog&&<MessageDeleteDialog canDeleteEveryone={isMine&&now-new Date(message.timestamp).getTime()<10*60*1000&&now>=new Date(message.timestamp).getTime()} onDeleteForMe={()=>{setShowDeleteDialog(false);onDelete(message,"me");}} onDeleteForEveryone={()=>{setShowDeleteDialog(false);onDelete(message,"everyone");}} onCancel={()=>setShowDeleteDialog(false)}/>}</div>
      <div className="nc-reaction-row">
        {counts.map(({emoji,users})=><button key={emoji} type="button" className={`nc-reaction-chip ${users.some(user=>user.userId===myId)?"active":""}`} title={users.map(user=>user.username).join(", ")} onClick={()=>onReaction(message.id,emoji)}>{emoji} <span>{users.length}</span></button>)}
        <div className="nc-reaction-picker" aria-label="Add reaction">
          {REACTION_CHOICES.map(emoji=><button key={emoji} type="button" title={`React with ${emoji}`} onClick={()=>onReaction(message.id,emoji)}>{emoji}</button>)}
        </div>
      </div>
      </>}{isMine&&<DeliveryBadge status={message.deliveryStatus}/>}
    </div>
  </div>;
}
