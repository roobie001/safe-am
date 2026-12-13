"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  Sparkles,
  Send,
  Mic,
  Square,
  ShieldCheck,
  AlertTriangle,
  Loader2,
  RotateCcw,
  Lock,
  Landmark,
  MessageSquareText,
  ClipboardPaste,
  AudioLines,
  ArrowRight,
  Receipt,
} from "lucide-react";
import { formatNaira } from "@/lib/format";

export interface AiOrderData {
  item_name: string | null;
  price_ngn: number | null;
  delivery_fee_ngn: number | null;
  delivery_note: string | null;
}

export interface AssistantMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  isVoice?: boolean;
}

type InputModeHint = "chat" | "paste" | "voice";

interface AiOrderAssistantProps {
  storeName: string;
  hasCompletedProfile: boolean;
  missingProfileFields?: string[];
  onRequireProfileSetup?: () => void;
  onOrderReady: (orderData: AiOrderData) => Promise<void> | void;
  isSubmittingOrder?: boolean;
  headerAction?: React.ReactNode;
}

const INITIAL_ASSISTANT_MESSAGE: AssistantMessage = {
  id: "welcome",
  role: "assistant",
  text: "Describe the deal, paste a chat/DM from anywhere, or record a voice note in English or Pidgin. I'll extract the escrow terms and check for missing clauses.",
};

function getSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "audio/webm";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function AiOrderAssistant({
  storeName,
  hasCompletedProfile,
  missingProfileFields = [],
  onRequireProfileSetup,
  onOrderReady,
  isSubmittingOrder = false,
  headerAction,
}: AiOrderAssistantProps) {
  const [messages, setMessages] = useState<AssistantMessage[]>([
    INITIAL_ASSISTANT_MESSAGE,
  ]);
  const [inputMode, setInputMode] = useState<InputModeHint>("chat");
  const [inputText, setInputText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [status, setStatus] = useState<"needs_info" | "complete">("needs_info");
  const [riskFlag, setRiskFlag] = useState<string | null>(null);
  const [orderData, setOrderData] = useState<AiOrderData | null>(null);

  // Voice recording & editable transcript state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  const [pendingTranscript, setPendingTranscript] = useState<string | null>(
    null
  );

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Auto-scroll chat history
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading, transcribing]);

  // Clean up media stream & timer on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== "inactive"
      ) {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore cleanup stop errors
        }
      }
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  async function transcribeVoiceNote(audioBlob: Blob, noteText?: string) {
    setError(null);
    setTranscribing(true);

    try {
      const formData = new FormData();
      formData.append("storeName", storeName.trim());
      formData.append("transcribeOnly", "true");
      const ext = audioBlob.type.includes("mp4") ? "m4a" : "webm";
      formData.append("audio", audioBlob, `voice-note.${ext}`);

      const res = await fetch("/api/order-assistant", {
        method: "POST",
        body: formData,
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to transcribe voice note.");
      }

      const cleanTranscript =
        typeof json.transcript === "string" ? json.transcript.trim() : "";
      if (!cleanTranscript) {
        throw new Error(
          "Could not hear any speech in the voice note. Please try again."
        );
      }

      const combined = noteText?.trim()
        ? `${noteText.trim()}\n${cleanTranscript}`
        : cleanTranscript;
      setPendingTranscript(combined);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Something went wrong while transcribing your voice note.";
      setError(msg);
    } finally {
      setTranscribing(false);
    }
  }

  async function submitToAssistant(opts: {
    userText?: string;
    audioBlob?: Blob;
    isVoice?: boolean;
  }) {
    const trimmedText = opts.userText?.trim() ?? "";
    if (!trimmedText && !opts.audioBlob) return;

    setError(null);

    const userMessage: AssistantMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      text: opts.audioBlob
        ? trimmedText || "Voice note recorded"
        : trimmedText,
      isVoice: Boolean(opts.audioBlob || opts.isVoice),
    };

    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    if (trimmedText) setInputText("");
    setLoading(true);

    try {
      const apiMessages = nextMessages
        .filter((m) => m.id !== "welcome")
        .map((m) => ({ role: m.role, text: m.text }));

      const formData = new FormData();
      formData.append("messages", JSON.stringify(apiMessages));
      formData.append("storeName", storeName.trim());

      if (opts.audioBlob) {
        const ext = opts.audioBlob.type.includes("mp4") ? "m4a" : "webm";
        formData.append("audio", opts.audioBlob, `voice-note.${ext}`);
      }

      const res = await fetch("/api/order-assistant", {
        method: "POST",
        body: formData,
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Could not analyze order details.");
      }

      setStatus(json.status === "complete" ? "complete" : "needs_info");
      setRiskFlag(json.risk_flag || null);
      setOrderData(json.orderData || null);

      const assistantReply: AssistantMessage = {
        id: `assistant-${Date.now()}`,
        role: "assistant",
        text: json.reply,
      };
      const cleanTranscript =
        typeof json.transcript === "string" ? json.transcript.trim() : "";

      setMessages((prev) => [
        ...prev.map((m) =>
          m.id === userMessage.id && cleanTranscript
            ? {
                ...m,
                text:
                  trimmedText && trimmedText !== "Voice note recorded"
                    ? `${trimmedText}\n\n${cleanTranscript}`
                    : cleanTranscript,
              }
            : m
        ),
        assistantReply,
      ]);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Something went wrong while analyzing your deal.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  function handleSendText() {
    if (loading || transcribing || isRecording) return;
    if (!inputText.trim()) return;
    void submitToAssistant({ userText: inputText });
  }

  function handleConfirmTranscript() {
    if (loading || transcribing || isRecording) return;
    const edited = pendingTranscript?.trim() ?? "";
    if (!edited) return;
    setPendingTranscript(null);
    void submitToAssistant({ userText: edited, isVoice: true });
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSendText();
    }
  }

  function stopStreamTracks() {
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
  }

  async function toggleRecording() {
    if (loading) return;
    setInputMode("voice");

    if (isRecording) {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== "inactive"
      ) {
        mediaRecorderRef.current.stop();
      }
      setIsRecording(false);
      return;
    }

    setError(null);

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setError(
        "Voice recording is not supported in this browser. You can type or paste a chat/DM instead."
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const mimeType = getSupportedAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        stopStreamTracks();
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        setIsRecording(false);
        setError("Microphone recording failed. Please try again.");
      };

      recorder.onstop = () => {
        stopStreamTracks();
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        setIsRecording(false);

        const resolvedMime =
          recorder.mimeType || mimeType || "audio/webm";
        const audioBlob = new Blob(audioChunksRef.current, {
          type: resolvedMime,
        });
        audioChunksRef.current = [];

        if (audioBlob.size === 0) {
          setError("No audio was captured. Please speak clearly and try again.");
          return;
        }

        const noteText = inputText.trim();
        if (noteText) setInputText("");
        void transcribeVoiceNote(audioBlob, noteText || undefined);
      };

      setRecordingSeconds(0);
      setIsRecording(true);
      recorder.start();

      timerRef.current = setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      stopStreamTracks();
      setIsRecording(false);
      const message =
        err instanceof Error && err.name === "NotAllowedError"
          ? "Microphone access was denied. Please allow microphone permission in your browser settings."
          : "Could not access microphone. Please check your audio device.";
      setError(message);
    }
  }

  function handleReset() {
    if (isRecording || transcribing) return;
    setMessages([INITIAL_ASSISTANT_MESSAGE]);
    setInputText("");
    setPendingTranscript(null);
    setError(null);
    setStatus("needs_info");
    setRiskFlag(null);
    setOrderData(null);
  }

  // Prerequisite Gate: Profile Check
  if (!hasCompletedProfile) {
    return (
      <div className="rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-xs space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-700">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 mb-1.5">
                <Landmark className="h-3 w-3" />
                <span>Payout Setup Required</span>
              </div>
              <h2 className="text-base font-extrabold tracking-tight text-zinc-950">
                Complete Store Name &amp; Bank Payout Details First
              </h2>
              <p className="text-sm text-zinc-600 mt-1 leading-relaxed">
                Before generating Paystack escrow links with the AI Order
                Assistant, complete your store and NUBAN bank payout profile on
                the right.
              </p>
            </div>
          </div>
          {headerAction}
        </div>

        {missingProfileFields.length > 0 && (
          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 space-y-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 block">
              Required Before Creating Orders
            </span>
            <ul className="space-y-1.5">
              {missingProfileFields.map((field) => (
                <li
                  key={field}
                  className="text-xs font-semibold text-zinc-800 flex items-center gap-2"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                  <span>{field}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {onRequireProfileSetup && (
          <button
            type="button"
            onClick={onRequireProfileSetup}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-sm font-bold shadow-xs transition active:scale-[0.99]"
          >
            <span>Complete Store &amp; Bank Details</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        )}
      </div>
    );
  }

  const isLowRisk = Boolean(riskFlag && /^low\s*risk/i.test(riskFlag.trim()));
  const hasResolvedDeliveryFee =
    typeof orderData?.delivery_fee_ngn === "number" &&
    Number.isFinite(orderData.delivery_fee_ngn) &&
    orderData.delivery_fee_ngn >= 0;
  const deliveryFeeNgn = hasResolvedDeliveryFee
    ? (orderData!.delivery_fee_ngn as number)
    : null;
  const totalLockedNgn =
    typeof orderData?.price_ngn === "number" &&
    orderData.price_ngn > 0 &&
    deliveryFeeNgn !== null
      ? orderData.price_ngn + deliveryFeeNgn
      : null;
  const canGenerateLink =
    status === "complete" &&
    Boolean(orderData?.item_name) &&
    typeof orderData?.price_ngn === "number" &&
    orderData.price_ngn > 0 &&
    deliveryFeeNgn !== null;

  const placeholderText =
    "Describe the deal, paste a chat/DM from anywhere, or record a voice note...";

  return (
    <div className="rounded-2xl border border-zinc-200/80 bg-white p-5 sm:p-6 shadow-xs space-y-4">
      {/* Assistant Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 pb-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-extrabold tracking-tight text-zinc-950 truncate">
                AI Order Assistant
              </h2>
              <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                Groq AI
              </span>
            </div>
            <p className="text-xs text-zinc-500 truncate">
              Creating escrow link for{" "}
              <span className="font-semibold text-zinc-900">{storeName}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {headerAction}
          <button
            type="button"
            onClick={handleReset}
            disabled={loading || transcribing || isRecording || isSubmittingOrder}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 px-2.5 py-1.5 text-xs font-semibold text-zinc-600 hover:text-zinc-950 transition disabled:opacity-40"
            title="Start a new deal"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Mode Pills */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setInputMode("chat");
            textareaRef.current?.focus();
          }}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition ${
            inputMode === "chat"
              ? "border-zinc-950 bg-zinc-950 text-white"
              : "border-zinc-200 bg-zinc-50 text-zinc-600 hover:text-zinc-950"
          }`}
        >
          <MessageSquareText className="h-3.5 w-3.5" />
          <span>Chat</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setInputMode("paste");
            textareaRef.current?.focus();
          }}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition ${
            inputMode === "paste"
              ? "border-zinc-950 bg-zinc-950 text-white"
              : "border-zinc-200 bg-zinc-50 text-zinc-600 hover:text-zinc-950"
          }`}
        >
          <ClipboardPaste className="h-3.5 w-3.5" />
          <span>Paste Chat / DM</span>
        </button>

        <button
          type="button"
          onClick={toggleRecording}
          disabled={loading || transcribing || isSubmittingOrder}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition ${
            isRecording
              ? "border-rose-500 bg-rose-50 text-rose-700"
              : inputMode === "voice"
                ? "border-zinc-950 bg-zinc-950 text-white"
                : "border-zinc-200 bg-zinc-50 text-zinc-600 hover:text-zinc-950"
          }`}
        >
          <AudioLines className="h-3.5 w-3.5" />
          <span>
            {isRecording
              ? `Recording ${formatDuration(recordingSeconds)}`
              : "Voice Note"}
          </span>
        </button>
      </div>

      {/* Scrollable Message History */}
      <div className="max-h-64 min-h-[170px] overflow-y-auto rounded-xl border border-zinc-200/80 bg-[#FAFAFA] p-3.5 space-y-3">
        {messages.map((msg) => {
          const isUser = msg.role === "user";
          return (
            <div
              key={msg.id}
              className={`flex ${isUser ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap ${
                  isUser
                    ? "bg-zinc-950 text-white rounded-br-sm shadow-xs"
                    : "bg-zinc-100 text-zinc-900 rounded-bl-sm border border-zinc-200/60"
                }`}
              >
                {msg.isVoice && (
                  <span className="mb-1.5 inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                    <AudioLines className="h-2.5 w-2.5" />
                    <span>Voice Note</span>
                  </span>
                )}
                <p>{msg.text}</p>
              </div>
            </div>
          );
        })}

        {(loading || transcribing) && (
          <div className="flex justify-start">
            <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-sm bg-zinc-100 border border-zinc-200/60 px-3.5 py-2.5 text-xs font-medium text-zinc-700">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600" />
              <span>
                {transcribing
                  ? "Transcribing voice note..."
                  : "Extracting deal terms..."}
              </span>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Error Banner */}
      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Multi-line Input + Voice Note Controls */}
      <div className="space-y-2">
        {isRecording && (
          <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
            <div className="flex items-center gap-2">
              <span className="relative flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-600" />
              </span>
              <span className="font-bold">
                Recording voice note ({formatDuration(recordingSeconds)})
              </span>
            </div>
            <button
              type="button"
              onClick={toggleRecording}
              className="rounded-lg bg-rose-600 hover:bg-rose-700 px-3 py-1 text-[11px] font-bold text-white transition"
            >
              Stop &amp; Transcribe
            </button>
          </div>
        )}

        {pendingTranscript !== null && (
          <div
            data-testid="editable-transcript-box"
            className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AudioLines className="h-4 w-4 text-emerald-700" />
                <span className="text-xs font-extrabold text-zinc-950">
                  Review &amp; Edit Voice Transcript
                </span>
              </div>
              <span className="rounded-full border border-emerald-200 bg-white px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                Before Extraction
              </span>
            </div>

            <p className="text-[11px] text-zinc-600">
              Fix any misheard item names, numbers, or delivery fees before
              extracting escrow terms.
            </p>

            <textarea
              rows={3}
              value={pendingTranscript}
              onChange={(e) => setPendingTranscript(e.target.value)}
              disabled={loading || transcribing || isSubmittingOrder}
              aria-label="Editable voice transcript"
              className="w-full resize-y rounded-lg border border-emerald-200 bg-white px-3 py-2 text-sm text-zinc-950 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15"
            />

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingTranscript(null)}
                disabled={loading || transcribing}
                className="rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 px-3 py-1.5 text-xs font-semibold text-zinc-700 transition disabled:opacity-40"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={handleConfirmTranscript}
                disabled={
                  loading ||
                  transcribing ||
                  isRecording ||
                  isSubmittingOrder ||
                  !pendingTranscript.trim()
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3.5 py-1.5 text-xs font-bold text-white transition disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Extract Order Terms</span>
              </button>
            </div>
          </div>
        )}

        <div className="rounded-xl border border-zinc-200 bg-white p-2.5 focus-within:border-zinc-950 focus-within:ring-2 focus-within:ring-zinc-950/10 transition">
          <textarea
            ref={textareaRef}
            rows={3}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={loading || transcribing || isSubmittingOrder}
            placeholder={placeholderText}
            className="w-full resize-none bg-transparent px-1.5 py-1 text-sm text-zinc-950 placeholder:text-zinc-400 outline-none disabled:opacity-60"
          />

          <div className="mt-2 flex items-center justify-between gap-2 border-t border-zinc-100 pt-2">
            <span className="text-[11px] text-zinc-400">
              Enter to send &middot; Shift+Enter for new line
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleRecording}
                disabled={loading || transcribing || isSubmittingOrder}
                title={isRecording ? "Stop recording" : "Record voice note"}
                className={`flex h-9 w-9 items-center justify-center rounded-lg border transition active:scale-95 disabled:opacity-40 ${
                  isRecording
                    ? "border-rose-600 bg-rose-600 text-white"
                    : "border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-zinc-300 hover:bg-zinc-100"
                }`}
              >
                {isRecording ? (
                  <Square className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>

              <button
                type="button"
                onClick={handleSendText}
                disabled={
                  loading ||
                  transcribing ||
                  isRecording ||
                  isSubmittingOrder ||
                  !inputText.trim()
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 px-3.5 text-xs font-bold text-white transition active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <span>Send</span>
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Live Deal Extraction Card (Financial Receipt Style) */}
      {orderData && (
        <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 pb-3">
            <div className="flex items-center gap-2">
              <Receipt className="h-4 w-4 text-emerald-600" />
              <span className="text-xs font-bold uppercase tracking-wider text-zinc-700">
                Extracted Escrow Terms
              </span>
            </div>

            {riskFlag && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                  isLowRisk
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-amber-200 bg-amber-50 text-amber-800"
                }`}
              >
                {isLowRisk ? (
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                )}
                <span>{riskFlag}</span>
              </span>
            )}
          </div>

          <div className="rounded-xl border border-zinc-200/80 bg-white divide-y divide-zinc-100 text-xs">
            <div className="flex items-center justify-between gap-4 px-3.5 py-2.5">
              <span className="font-medium text-zinc-500">Item / Service</span>
              <span
                className={`font-bold text-right ${
                  orderData.item_name ? "text-zinc-950" : "text-zinc-400 italic"
                }`}
              >
                {orderData.item_name || "Awaiting item"}
              </span>
            </div>

            <div className="flex items-center justify-between gap-4 px-3.5 py-2.5">
              <span className="font-medium text-zinc-500">Price</span>
              <span
                className={`font-mono text-xs font-bold tabular-nums ${
                  orderData.price_ngn ? "text-zinc-950" : "text-zinc-400 italic"
                }`}
              >
                {orderData.price_ngn
                  ? formatNaira(orderData.price_ngn)
                  : "Awaiting price"}
              </span>
            </div>

            <div className="flex items-center justify-between gap-4 px-3.5 py-2.5">
              <span className="font-medium text-zinc-500">Delivery Fee</span>
              <span
                className={`font-mono text-xs font-semibold tabular-nums ${
                  deliveryFeeNgn !== null
                    ? "text-zinc-800"
                    : "font-sans font-normal text-amber-700 italic"
                }`}
              >
                {deliveryFeeNgn !== null
                  ? formatNaira(deliveryFeeNgn)
                  : "Awaiting delivery fee"}
              </span>
            </div>

            <div className="flex items-center justify-between gap-4 bg-emerald-50/50 px-3.5 py-2.5">
              <span className="font-bold text-zinc-800">
                Total Locked in Escrow
              </span>
              <span
                className={`font-mono text-sm font-extrabold tabular-nums ${
                  totalLockedNgn !== null
                    ? "text-emerald-700"
                    : "font-sans text-xs font-medium text-zinc-400 italic"
                }`}
              >
                {totalLockedNgn !== null
                  ? formatNaira(totalLockedNgn)
                  : deliveryFeeNgn === null
                  ? "Awaiting delivery fee"
                  : "Awaiting price"}
              </span>
            </div>

            <div className="flex items-start justify-between gap-4 px-3.5 py-2.5">
              <span className="font-medium text-zinc-500 shrink-0">
                Delivery / Terms Note
              </span>
              <span
                className={`text-right ${
                  orderData.delivery_note
                    ? "font-medium text-zinc-900"
                    : "text-zinc-400 italic"
                }`}
              >
                {orderData.delivery_note || "None specified"}
              </span>
            </div>
          </div>

          {canGenerateLink && (
            <button
              type="button"
              onClick={() => onOrderReady(orderData)}
              disabled={isSubmittingOrder}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-xs transition active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isSubmittingOrder ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Generating Paystack Escrow Link...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="h-4 w-4" />
                  <span>Generate Paystack Escrow Link</span>
                </>
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
