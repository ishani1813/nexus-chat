export function parseForwardedMessage(content:string):{sender:string;content:string}|null{
  const match=content.match(/^↪ Forwarded from ([^\\n]+)\\n([\\s\\S]*)$/);
  return match?{sender:match[1],content:match[2]}:null;
}
