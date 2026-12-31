import { useRef, useState } from "react";

export const MAX_IMAGE_MESSAGE_LENGTH = 2_100_000;

export function isImageMessageContent(content: string): boolean {
  return content.length <= MAX_IMAGE_MESSAGE_LENGTH &&
    /^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(content);
}

export function messagePreview(content: string): string {
  return isImageMessageContent(content) ? "📷 Image" : content;
}

async function fileToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the image."));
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
    <img src={src} alt="Image ready to send" style={{width:76,height:64,objectFit:"cover",borderRadius:7}} />
    <span style={{fontSize:12,opacity:.75}}>Image ready to send</span>
    <button type="button" onClick={onRemove} aria-label="Remove attached image"
      style={{border:0,background:"transparent",color:"var(--text,#fff)",cursor:"pointer",fontSize:20}}>×</button>
  </div>;
}

export function MessageContent({ content }: { content: string }) {
  if (isImageMessageContent(content)) {
    return <a href={content} target="_blank" rel="noreferrer" aria-label="Open shared image">
      <img src={content} alt="Shared image" loading="lazy" decoding="async"
        style={{display:"block",maxWidth:"min(320px,70vw)",maxHeight:320,width:"auto",height:"auto",
          objectFit:"contain",borderRadius:9,cursor:"zoom-in"}} />
    </a>;
  }
  return <span style={{whiteSpace:"pre-wrap"}}>{content}</span>;
}
