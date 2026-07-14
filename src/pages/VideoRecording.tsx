import { useEffect, useRef, useState } from "react";
import PageHeader from "../components/PageHeader";
import PreviewFrame from "../components/PreviewFrame";
import { useApp } from "../context/AppContext";
import { resolveTargetUrl } from "../services/urlUtils";
import {
  deleteVideoBlob,
  getVideoBlob,
  pickRecorderMimeType,
  saveVideoBlob,
} from "../services/videoStorage";
import type { VideoRecording } from "../types";

function formatDuration(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function VideoPlayer({
  video,
  onDelete,
}: {
  video: VideoRecording;
  onDelete: () => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;

    void (async () => {
      try {
        const blob = await getVideoBlob(video.id);
        if (!blob || cancelled) {
          if (!cancelled) {
            setLoadError("Recording file not found. It may have been cleared from browser storage.");
          }
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        if (!cancelled) {
          setSrc(objectUrl);
        }
      } catch {
        if (!cancelled) {
          setLoadError("Could not load recording.");
        }
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [video.id]);

  const download = async () => {
    const blob = await getVideoBlob(video.id);
    if (!blob) {
      alert("Recording file not found.");
      return;
    }
    const url = URL.createObjectURL(blob);
    const ext = video.mimeType.includes("mp4") ? "mp4" : "webm";
    const link = document.createElement("a");
    link.href = url;
    link.download = `${video.name}.${ext}`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="video-card">
      {loadError ? (
        <div className="empty-state">{loadError}</div>
      ) : src ? (
        <video src={src} controls preload="metadata" />
      ) : (
        <div className="empty-state">Loading recording...</div>
      )}
      <div className="gallery-info">
        <strong>{video.name}</strong>
        <small>
          {new Date(video.createdAt).toLocaleString()} — {formatDuration(video.duration)}
        </small>
        <div className="gallery-actions">
          <button type="button" className="btn btn-secondary" onClick={() => void download()}>
            Download
          </button>
          <button type="button" className="btn-danger-text" onClick={onDelete}>
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}

export default function VideoRecordingPage() {
  const { videos, setVideos, targetUrl } = useApp();
  const [recording, setRecording] = useState(false);
  const [name, setName] = useState("");
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const durationRef = useRef(0);
  const nameRef = useRef("");
  const recordingCountRef = useRef(0);

  useEffect(() => {
    nameRef.current = name;
  }, [name]);

  useEffect(() => {
    recordingCountRef.current = videos.length;
  }, [videos.length]);

  const clearTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  const finalizeRecording = async () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === "inactive") {
      return;
    }

    try {
      if (recorder.state === "recording") {
        recorder.requestData();
        recorder.stop();
      }
    } catch {
      stopStream();
      setRecording(false);
      clearTimer();
    }
  };

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setError("Screen recording is not supported in this browser.");
      return;
    }

    setError(null);

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });

      streamRef.current = stream;
      chunksRef.current = [];
      durationRef.current = 0;
      setDuration(0);

      const { mimeType, blobType } = pickRecorderMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        setError("Recording failed. Try again or choose a different screen/window.");
        void finalizeRecording();
      };

      recorder.onstop = () => {
        void (async () => {
          clearTimer();
          setRecording(false);
          stopStream();

          const blob = new Blob(chunksRef.current, { type: blobType });
          chunksRef.current = [];

          if (blob.size === 0) {
            setError("No video data was captured. Select a screen or window and try again.");
            return;
          }

          const id = crypto.randomUUID();
          const finalDuration = durationRef.current;
          const recordingName =
            nameRef.current.trim() || `Recording ${recordingCountRef.current + 1}`;

          try {
            await saveVideoBlob(id, blob);

            const entry: VideoRecording = {
              id,
              name: recordingName,
              duration: finalDuration,
              createdAt: new Date().toISOString(),
              notes: "",
              mimeType: blobType,
            };

            setVideos((prev) => [entry, ...prev]);
            setName("");
            setDuration(0);
            durationRef.current = 0;
          } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to save recording.");
          }
        })();
      };

      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        void finalizeRecording();
      });

      recorder.start(1000);
      setRecording(true);

      const start = Date.now();
      timerRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - start) / 1000);
        durationRef.current = elapsed;
        setDuration(elapsed);
      }, 1000);
    } catch (err) {
      stopStream();
      const message =
        err instanceof Error
          ? err.message
          : "Could not start recording. Grant screen share permission.";
      setError(message);
    }
  };

  const stopRecording = () => {
    void finalizeRecording();
  };

  const remove = (id: string) => {
    void deleteVideoBlob(id);
    setVideos((prev) => prev.filter((video) => video.id !== id));
  };

  const previewUrl = resolveTargetUrl(targetUrl) ?? "/demo";

  return (
    <div>
      <PageHeader
        title="Video Recording"
        description="Record your testing session. Select the AppLens window, browser tab, or screen to capture."
      />

      <PreviewFrame url={previewUrl} height={250} />

      <div className="capture-form">
        <input
          placeholder="Recording name (optional)"
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={recording}
        />
        {recording ? (
          <button type="button" className="btn btn-danger" onClick={stopRecording}>
            Stop Recording ({formatDuration(duration)})
          </button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => void startRecording()}>
            Start Screen Recording
          </button>
        )}
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {recording && (
        <div className="recording-indicator">
          <span className="rec-dot" /> Recording in progress...
        </div>
      )}

      <div className="video-list">
        {videos.length === 0 ? (
          <p className="empty-state">
            No recordings yet. Start a screen recording to capture your test session.
          </p>
        ) : (
          videos.map((video) => (
            <VideoPlayer key={video.id} video={video} onDelete={() => remove(video.id)} />
          ))
        )}
      </div>
    </div>
  );
}
