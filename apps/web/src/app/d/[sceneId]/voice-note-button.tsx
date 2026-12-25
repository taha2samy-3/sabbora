"use client";
// Voice note recorder button for Docs (browser MediaRecorder -> SeaweedFS -> inline audio link).
import { Loader2, Mic, Square } from "lucide-react";
import { useRef, useState } from "react";
import { iconButton, Tip } from "../../ui.tsx";

export function VoiceNoteButton({
  sceneId,
  onUploaded,
}: {
  sceneId: string;
  onUploaded: (url: string) => void;
}) {
  const [recording, setRecording] = useState(false);
  const [uploading, setUploading] = useState(false);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const toggle = async () => {
    if (uploading) return;
    if (recording && recRef.current) {
      recRef.current.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream, { mimeType: "audio/webm" });
      chunksRef.current = [];
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      mr.onstop = async () => {
        for (const t of stream.getTracks()) t.stop();
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        setUploading(true);
        try {
          const res = await fetch(`/api/scenes/${sceneId}/audio`, {
            method: "POST",
            headers: { "content-type": "audio/webm" },
            body: blob,
          });
          if (res.ok) {
            const out = (await res.json()) as { url: string };
            onUploaded(out.url);
          }
        } finally {
          setUploading(false);
        }
      };
      recRef.current = mr;
      mr.start();
      setRecording(true);
    } catch {
      setRecording(false);
    }
  };

  return (
    <Tip label={recording ? "Stop & attach voice note" : "Record voice note"} align="end">
      <button
        type="button"
        disabled={uploading}
        onClick={() => void toggle()}
        aria-label={recording ? "Stop recording" : "Record voice note"}
        className={iconButton(recording, "md", recording ? "text-red-600" : "")}
      >
        {uploading ? (
          <Loader2 className="h-[18px] w-[18px] animate-spin" aria-hidden />
        ) : recording ? (
          <Square className="h-4 w-4 fill-current" aria-hidden />
        ) : (
          <Mic className="h-[18px] w-[18px]" aria-hidden />
        )}
      </button>
    </Tip>
  );
}
