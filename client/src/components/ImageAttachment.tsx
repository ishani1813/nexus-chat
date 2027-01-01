import { useRef, useState } from "react";

export const MAX_IMAGE_MESSAGE_LENGTH = 2_100_000;
export const MAX_DOCUMENT_MESSAGE_LENGTH = 7_100_000;
export const MAX_VIDEO_MESSAGE_LENGTH = 14_100_000;
export const MAX_AUDIO_MESSAGE_LENGTH = 4_100_000;
const DOCUMENT_TYPES: Record<string, string> = {
  pdf:"application/pdf",doc:"application/msword",docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls:"application/vnd.ms-excel",xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt:"application/vnd.ms-powerpoint",pptx:"application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt:"text/plain",csv:"text/csv",rtf:"application/rtf",
};
export function isDocumentMessageContent(content: string): boolean {
  return content.length <= MAX_DOCUMENT_MESSAGE_LENGTH && /^data:(?:application\/(?:pdf|msword|vnd\.openxmlformats-officedocument\.(?:wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation)|vnd\.ms-excel|vnd\.ms-powerpoint|rtf)|text\/(?:plain|csv));name=[^;]{1,255};base64,[A-Za-z0-9+/]+={0,2}$/.test(content);
}
export function isVideoMessageContent(content: string): boolean {
  return content.length <= MAX_VIDEO_MESSAGE_LENGTH &&
    /^data:video\/(?:mp4|webm|quicktime);name=[^;]{1,255};base64,[A-Za-z0-9+/]+={0,2}$/.test(content);
}
export function isAudioMessageContent(content: string): boolean {
    /^data:audio\/(?:webm|mp4|ogg|mpeg|wav);base64,[A-Za-z0-9+/]+={0,2}$/.test(content);
    /^data:audio\\/(?:webm|mp4|ogg|mpeg|wav);base64,[A-Za-z0-9+/]+={0,2}$/.test(content);
}
export function isAttachmentMessageContent(content: string): boolean {
  return isImageMessageContent(content) || isDocumentMessageContent(content) || isVideoMessageContent(content) || isAudioMessageContent(content);
}
function attachmentName(content: string): string { const match=content.match(/;name=([^;]+);base64,/); try{return match?decodeURIComponent(match[1]):'Document';}catch{return 'Document';} }

export function isImageMessageContent(content: string): boolean {
  return content.length <= MAX_IMAGE_MESSAGE_LENGTH &&
    /^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(content);
}

export function messagePreview(content: string): string {
  return isImageMessageContent(content) ? "📷 Image" : isVideoMessageContent(content) ? "🎬 " + attachmentName(content) : isAudioMessageContent(content) ? "🎙 Voice message" : isDocumentMessageContent(content) ? "📎 " + attachmentName(content) : content;
}

async function fileToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the file."));
    reader.readAsDataURL(blob);
  });
}

async function compressImage(file: File): Promise<string> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Choose a JPG, PNG, or WebP image.");
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error("Choose an image smaller than 10 MB.");
  }

  const bitmap = await createImageBitmap(file);
  try {
    let width = bitmap.width;
    let height = bitmap.height;
    const maxDimension = 1600;
    const scale = Math.min(1, maxDimension / Math.max(width, height));
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser could not process this image.");
    context.drawImage(bitmap, 0, 0, width, height);

    let blob: Blob | null = null;
    for (const quality of [0.84, 0.72, 0.60, 0.50]) {
      blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", quality));
      if (blob && blob.size <= 1.5 * 1024 * 1024) break;
    }
    if (!blob || blob.size > 1.5 * 1024 * 1024) {
      throw new Error("This image is too large to send after compression. Choose a smaller image.");
    }
    return await fileToDataUrl(blob);
  } finally {
    bitmap.close();
  }
}

export function ImageAttachmentPicker({ onImageReady, disabled }: {
  onImageReady: (dataUrl: string) => void;
  disabled: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const chooseImage = async (file?: File) => {
    if (!file) return;
    setLoading(true);
    try {
      onImageReady(await compressImage(file));
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Could not prepare this image.");
    } finally {
      setLoading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };
  return <>
    <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" hidden
      onChange={event => void chooseImage(event.target.files?.[0])} />
    <button type="button" className="nc-header-action" disabled={disabled || loading}
      onClick={() => inputRef.current?.click()} aria-label="Attach image" title="Attach image">
      {loading ? "…" : "▧"}
    </button>
  </>;
}

export function ImageAttachmentPreview({ src, onRemove }: {
  src: string;
  onRemove: () => void;
}) {
  return <div style={{display:"flex",alignItems:"center",gap:10,padding:"9px 12px",marginBottom:8,
    borderRadius:10,border:"1px solid var(--border,rgba(150,150,170,.2))",
    background:"var(--panel,rgba(120,100,180,.08))",width:"fit-content",maxWidth:"100%"}}>
    {isImageMessageContent(src) ? <img src={src} alt="Image ready to send" style={{width:76,height:64,objectFit:"cover",borderRadius:7}} /> : <span aria-hidden="true" style={{fontSize:28}}>{isAudioMessageContent(src)?"🎙":isVideoMessageContent(src)?"🎬":"📎"}</span>}
    <span style={{fontSize:12,opacity:.75,maxWidth:220,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{isAudioMessageContent(src)?"Voice message ready to send":isDocumentMessageContent(src)||isVideoMessageContent(src) ? attachmentName(src) : "Image ready to send"}</span>
    <button type="button" onClick={onRemove} aria-label="Remove attachment"
      style={{border:0,background:"transparent",color:"var(--text,#fff)",cursor:"pointer",fontSize:20}}>×</button>
  </div>;
}

export function DocumentAttachmentPicker({ onFileReady, disabled }: { onFileReady:(dataUrl:string)=>void; disabled:boolean }) {
  const inputRef=useRef<HTMLInputElement>(null); const [loading,setLoading]=useState(false);
  const chooseFile=async(file?:File)=>{ if(!file)return; setLoading(true); try {
    const ext=file.name.split('.').pop()?.toLowerCase()||''; const mime=DOCUMENT_TYPES[ext];
    if(!mime || (file.type && file.type!==mime && !(ext==='csv'&&file.type==='application/vnd.ms-excel'))) throw new Error('Choose PDF, Word, Excel, PowerPoint, TXT, CSV, or RTF.');
    if(file.size>5*1024*1024) throw new Error('Documents must be 5 MB or smaller.');
    const data=await fileToDataUrl(file); const comma=data.indexOf(','); if(comma<0) throw new Error('Could not prepare this document.');
    onFileReady('data:'+mime+';name='+encodeURIComponent(file.name)+';base64,'+data.slice(comma+1));
  } catch(error) { window.alert(error instanceof Error?error.message:'Could not prepare this document.'); } finally {setLoading(false);if(inputRef.current)inputRef.current.value='';} };
  return <><input ref={inputRef} type='file' accept='.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.rtf' hidden onChange={event=>void chooseFile(event.target.files?.[0])}/>
    <button type='button' className='nc-header-action' disabled={disabled||loading} onClick={()=>inputRef.current?.click()} aria-label='Attach document' title='Attach document'>{loading?'…':'📎'}</button></>;
}

export function VideoAttachmentPicker({ onVideoReady, disabled }: { onVideoReady:(dataUrl:string)=>void; disabled:boolean }) {
  const inputRef=useRef<HTMLInputElement>(null); const [loading,setLoading]=useState(false);
  const chooseVideo=async(file?:File)=>{ if(!file)return; setLoading(true); try {
    const ext=file.name.split('.').pop()?.toLowerCase()||'';
    const mimeByExtension:Record<string,string>={mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime'};
    const mime=mimeByExtension[ext];
    if(!mime || (file.type && file.type!==mime && !(ext==='mov'&&file.type==='video/mp4'))) throw new Error('Choose an MP4, WebM, or MOV video.');
    if(file.size>10*1024*1024) throw new Error('Videos must be 10 MB or smaller.');
    const data=await fileToDataUrl(file); const comma=data.indexOf(','); if(comma<0) throw new Error('Could not prepare this video.');
    onVideoReady('data:'+mime+';name='+encodeURIComponent(file.name)+';base64,'+data.slice(comma+1));
  } catch(error) { window.alert(error instanceof Error?error.message:'Could not prepare this video.'); } finally {setLoading(false);if(inputRef.current)inputRef.current.value='';} };
  return <><input ref={inputRef} type='file' accept='video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov' hidden onChange={event=>void chooseVideo(event.target.files?.[0])}/>
    <button type='button' className='nc-header-action' disabled={disabled||loading} onClick={()=>inputRef.current?.click()} aria-label='Attach video' title='Attach video'>{loading?'…':'🎬'}</button></>;
}

export function VoiceMessageRecorder({ onAudioReady, disabled }: { onAudioReady:(dataUrl:string)=>void; disabled:boolean }) {
  const recorderRef=useRef<MediaRecorder|null>(null);
  const streamRef=useRef<MediaStream|null>(null);
  const chunksRef=useRef<Blob[]>([]);
  const timerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
  const discardRef=useRef(false);
  const [recording,setRecording]=useState(false);
  const [preparing,setPreparing]=useState(false);
  const [seconds,setSeconds]=useState(0);
  const stopTracks=()=>{streamRef.current?.getTracks().forEach(track=>track.stop());streamRef.current=null;};
  const stopRecording=()=>{if(timerRef.current)clearTimeout(timerRef.current);timerRef.current=null;if(recorderRef.current&&recorderRef.current.state!=="inactive")recorderRef.current.stop();setRecording(false);};
  const startRecording=async()=>{
    if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==="undefined"){window.alert("Voice recording is not supported by this browser.");return;}
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:true});
      streamRef.current=stream;chunksRef.current=[];discardRef.current=false;
      const mimeType=["audio/webm;codecs=opus","audio/webm","audio/mp4","audio/ogg;codecs=opus"].find(type=>MediaRecorder.isTypeSupported(type));
      const recorder=new MediaRecorder(stream,mimeType?{mimeType}:undefined);
      recorderRef.current=recorder;
      recorder.ondataavailable=event=>{if(event.data.size)chunksRef.current.push(event.data);};
      recorder.onstop=async()=>{
        stopTracks();
        if(discardRef.current){chunksRef.current=[];return;}
        const blob=new Blob(chunksRef.current,{type:recorder.mimeType||"audio/webm"});chunksRef.current=[];
        if(!blob.size)return;
        if(blob.size>3*1024*1024){window.alert("Voice messages must be 3 MB or smaller. Please record a shorter message.");return;}
        setPreparing(true);
        try{const data=await fileToDataUrl(blob);const comma=data.indexOf(",");if(comma<0)throw new Error("Could not prepare this recording.");onAudioReady("data:"+blob.type.split(";")[0]+";base64,"+data.slice(comma+1));}
        catch(error){window.alert(error instanceof Error?error.message:"Could not prepare this voice message.");}
        finally{setPreparing(false);}
      };
      recorder.start(250);setSeconds(0);setRecording(true);
      const started=Date.now();
      const tick=()=>{const elapsed=Math.floor((Date.now()-started)/1000);setSeconds(elapsed);if(elapsed>=120){stopRecording();return;}timerRef.current=setTimeout(tick,250);};
      timerRef.current=setTimeout(tick,250);
    }catch{stopTracks();window.alert("Microphone access was denied or unavailable. Allow microphone access and try again.");}
  };
  const cancelRecording=()=>{discardRef.current=true;stopRecording();chunksRef.current=[];};
  return <span style={{display:"inline-flex",alignItems:"center",gap:5}}>
    <button type="button" className="nc-header-action" disabled={disabled||preparing} onClick={()=>recording?stopRecording():void startRecording()} aria-label={recording?"Stop voice recording":"Record voice message"} title={recording?"Stop and attach recording":"Record voice message"}>{preparing?"…":recording?"⏹":"🎙"}</button>
    {recording&&<><span aria-live="off" style={{fontSize:11,color:"var(--accent,#a98dff)",fontVariantNumeric:"tabular-nums"}}>● {Math.floor(seconds/60)}:{String(seconds%60).padStart(2,"0")}</span><button type="button" className="nc-reply-action" onClick={cancelRecording} aria-label="Cancel recording">Cancel</button></>}
  </span>;
}

export function MessageContent({ content }: { content: string }) {
  if(isAudioMessageContent(content)){
    return <audio controls preload="metadata" aria-label="Voice message" style={{display:"block",width:"min(280px,65vw)",maxWidth:"100%"}} src={content}/>;
  }
  if (isVideoMessageContent(content)) {
    const mime=content.slice(5,content.indexOf(";name=")), name=attachmentName(content), data=content.slice(content.indexOf(";base64,")+8);
    return <video controls playsInline preload="metadata" aria-label={"Shared video: "+name}
      style={{display:"block",maxWidth:"min(360px,70vw)",maxHeight:320,width:"100%",borderRadius:9,background:"#000"}}
      src={"data:"+mime+";base64,"+data}/>;
  }
  if (isImageMessageContent(content)) {
    return <a href={content} target="_blank" rel="noreferrer" aria-label="Open shared image">
      <img src={content} alt="Shared image" loading="lazy" decoding="async"
        style={{display:"block",maxWidth:"min(320px,70vw)",maxHeight:320,width:"auto",height:"auto",
          objectFit:"contain",borderRadius:9,cursor:"zoom-in"}} />
    </a>;
  }
  if (isDocumentMessageContent(content)) {
    const mime=content.slice(5,content.indexOf(";name=")), name=attachmentName(content), data=content.slice(content.indexOf(";base64,")+8);
    return <a href={"data:"+mime+";base64,"+data} download={name} style={{display:"flex",alignItems:"center",gap:10,minWidth:190,maxWidth:"min(320px,70vw)",padding:"11px 13px",borderRadius:9,border:"1px solid var(--border,rgba(150,150,170,.25))",background:"var(--panel,rgba(120,100,180,.08))",color:"var(--text,inherit)",textDecoration:"none"}}>
      <span aria-hidden="true" style={{fontSize:25}}>📄</span><span style={{minWidth:0,flex:1,fontSize:13,overflowWrap:"anywhere"}}><strong>{name}</strong><small style={{display:"block",opacity:.65,marginTop:3}}>Document · Download</small></span><span aria-hidden="true">↓</span>
    </a>;
  }
  return <span style={{whiteSpace:"pre-wrap"}}>{content}</span>;
}
