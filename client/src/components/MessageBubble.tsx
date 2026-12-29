import { Avatar } from "./Avatar";
import { formatTime, shouldGroup } from "../utils/helpers";
import type { ChatMessage, DeliveryStatus } from "../types";

const DELIVERY_MAP:Record<DeliveryStatus,{icon:string;color:string}> = {
  sending:{icon:"◌",color:"#b9a5ff"},sent:{icon:"✓",color:"#b9a5ff"},
  delivered:{icon:"✓✓",color:"#55d6a2"},failed:{icon:"!",color:"#ff7185"}
};
function DeliveryBadge({status}:{status?:DeliveryStatus}) {
  const value = status ? DELIVERY_MAP[status] : undefined;
  return value ? <span className="nc-delivery" style={{color:value.color}}>{value.icon}</span> : null;
}
interface MessageBubbleProps {message:ChatMessage;prevMessage?:ChatMessage;myId:string|null;}
export function MessageBubble({message,prevMessage,myId}:MessageBubbleProps) {
  if(message.type==="system") return <div className="nc-system-message">{message.content}</div>;
  const isMine = message.userId===myId || message.isMine;
  const grouped = shouldGroup(prevMessage,message);
  return <div className={`nc-message ${isMine?"mine":""} ${grouped?"grouped":""}`}>
    <div className="nc-message-avatar">{!isMine&&!grouped&&<Avatar username={message.username} size={32}/>}</div>
    <div className="nc-message-body">
      {!grouped&&<div className="nc-message-meta"><span className="nc-message-author">{isMine?"You":message.username}</span><span className="nc-message-time">{formatTime(message.timestamp)}</span></div>}
      <div className="nc-message-bubble">{message.content}</div>
      {isMine&&<DeliveryBadge status={message.deliveryStatus}/>}
    </div>
  </div>;
}
