import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";
import "./App.css";

type ChatParticipant = { user?: { id: string; name: string; email: string } };
type Chat = {
  id: string;
  type: "private" | "group";
  title?: string | null;
  participants?: ChatParticipant[];
};
type Message = {
  id: string;
  content: string;
  fileUrl?: string | null;
  sender?: { email?: string; name?: string };
  createdAt: string;
};
type AuthResponse = { accessToken: string; user: { id: string; name: string; email: string } };
type RemoteStream = { socketId: string; stream: MediaStream };
type ScheduledMeeting = {
  id: string;
  title: string;
  startTimeLocal: string | null;
  timezone: string;
  inviteLink: string;
  roomId: string;
  durationMinutes: number;
  isRecorded?: boolean;
};
type MeetingParticipant = {
  userId: string;
  email?: string;
  name?: string;
  role: "admin" | "moderator" | "guest";
};
type MeetingRole = MeetingParticipant["role"] | "";
type RecordingRow = {
  id: string;
  status: string;
  fileUrl?: string | null;
  startedAt: string;
  endedAt?: string | null;
  errorMessage?: string | null;
};

const API_BASE = "http://localhost:3001";
const TIMEZONES = ["Europe/Kyiv", "Europe/Warsaw", "UTC", "America/New_York"];

function getInitialMeetingStart() {
  const nextHour = new Date();
  nextHour.setHours(nextHour.getHours() + 1, 0, 0, 0);
  return nextHour.toISOString().slice(0, 16);
}

function formatMeetingTime(value: string | null, timezone: string) {
  if (!value) return "Час не вказано";
  return new Intl.DateTimeFormat("uk-UA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  }).format(new Date(value));
}

function shortId(value: string) {
  return value ? `${value.slice(0, 8)}...` : "-";
}

export function App() {
  const [email, setEmail] = useState("demo@teamsanalog.local");
  const [name, setName] = useState("Demo User");
  const [password, setPassword] = useState("123456");
  const [token, setToken] = useState("");
  const [myUserId, setMyUserId] = useState("");
  const [myEmail, setMyEmail] = useState("");
  const [chats, setChats] = useState<Chat[]>([]);
  const [activeChatId, setActiveChatId] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [messageText, setMessageText] = useState("");
  const [targetUserId, setTargetUserId] = useState("");
  const [groupTitle, setGroupTitle] = useState("Командний канал");
  const [groupParticipants, setGroupParticipants] = useState("");
  const [status, setStatus] = useState("Готово до роботи");
  const [meetings, setMeetings] = useState<ScheduledMeeting[]>([]);
  const [meetingTitle, setMeetingTitle] = useState("Планування спринту");
  const [meetingStart, setMeetingStart] = useState(getInitialMeetingStart);
  const [meetingTimezone, setMeetingTimezone] = useState("Europe/Kyiv");
  const [meetingDuration, setMeetingDuration] = useState(30);
  const [meetingRecorded, setMeetingRecorded] = useState(false);
  const [meetingInvitedIds, setMeetingInvitedIds] = useState("");
  const [inviteTokenInput, setInviteTokenInput] = useState("");
  const [meetingRoomId, setMeetingRoomId] = useState("");
  const [meetingParticipants, setMeetingParticipants] = useState<MeetingParticipant[]>([]);
  const [inCall, setInCall] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [remoteStreams, setRemoteStreams] = useState<RemoteStream[]>([]);
  const [myRole, setMyRole] = useState<MeetingRole>("");
  const [muteTargetUserId, setMuteTargetUserId] = useState("");
  const [recordings, setRecordings] = useState<RecordingRow[]>([]);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const peerConnectionsRef = useRef<Record<string, RTCPeerConnection>>({});
  const activeRoomIdRef = useRef("");

  const activeChat = useMemo(() => chats.find((chat) => chat.id === activeChatId), [activeChatId, chats]);
  const canModerate = myRole === "admin" || myRole === "moderator";

  useEffect(() => {
    const inviteToken = window.location.pathname.match(/\/join\/([^/]+)/)?.[1];
    if (inviteToken) setInviteTokenInput(decodeURIComponent(inviteToken));
  }, []);

  useEffect(() => {
    if (!token) return;
    void loadChats();
    void loadMeetings();
  }, [token]);

  useEffect(() => {
    return () => {
      void endCall();
    };
  }, []);

  async function authRequest(path: string, body: unknown): Promise<AuthResponse> {
    const response = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(await response.text());
    return response.json() as Promise<AuthResponse>;
  }

  async function authedFetch<T>(path: string, init?: RequestInit): Promise<T> {
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `Bearer ${token}`);
    const response = await fetch(`${API_BASE}${path}`, { ...init, headers });
    if (!response.ok) throw new Error(await response.text());
    return response.json() as Promise<T>;
  }

  async function runAction(action: () => Promise<void>, success?: string) {
    try {
      await action();
      if (success) setStatus(success);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Сталася невідома помилка");
    }
  }

  async function register(e: FormEvent) {
    e.preventDefault();
    await runAction(async () => {
      const data = await authRequest("/auth/register", { name, email, password });
      setToken(data.accessToken);
      setMyUserId(data.user.id);
      setMyEmail(data.user.email);
    }, "Обліковий запис створено");
  }

  async function login() {
    await runAction(async () => {
      const data = await authRequest("/auth/login", { email, password });
      setToken(data.accessToken);
      setMyUserId(data.user.id);
      setMyEmail(data.user.email);
    }, "Вхід виконано");
  }

  async function loadChats() {
    const data = await authedFetch<Chat[]>("/chat");
    setChats(data);
  }

  async function loadMeetings() {
    const data = await authedFetch<ScheduledMeeting[]>("/meetings");
    setMeetings(data);
  }

  async function loadMeetingParticipants(roomId = meetingRoomId.trim()) {
    if (!roomId || !token) return;
    const data = await authedFetch<MeetingParticipant[]>(`/meetings/${roomId}/participants`);
    setMeetingParticipants(data);
  }

  async function loadRecordingsForRoom() {
    const id = activeRoomIdRef.current || meetingRoomId.trim();
    if (!id || !token) return;
    const data = await authedFetch<RecordingRow[]>(`/meetings/${id}/recordings`);
    setRecordings(data);
  }

  async function scheduleMeeting() {
    await runAction(async () => {
      const ids = meetingInvitedIds
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);

      await authedFetch("/meetings/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: meetingTitle,
          startTimeLocal: meetingStart,
          timezone: meetingTimezone,
          durationMinutes: meetingDuration,
          isRecorded: meetingRecorded,
          invitedUserIds: ids,
        }),
      });
      await loadMeetings();
    }, "Зустріч заплановано, запрошення створено");
  }

  async function resolveInviteByToken() {
    await runAction(async () => {
      if (!inviteTokenInput.trim()) return;
      const response = await fetch(`${API_BASE}/meetings/invite/${encodeURIComponent(inviteTokenInput.trim())}`);
      if (!response.ok) throw new Error(await response.text());
      const data = (await response.json()) as { roomId: string; title: string };
      setMeetingRoomId(data.roomId);
      setStatus(`Кімната для зустрічі "${data.title}" готова`);
    });
  }

  async function loadMessages(chatId: string) {
    const data = await authedFetch<Message[]>(`/chat/${chatId}/messages`);
    setMessages(data);
  }

  async function openChat(chat: Chat) {
    setActiveChatId(chat.id);
    await loadMessages(chat.id);
  }

  async function createPrivateChat() {
    await runAction(async () => {
      await authedFetch("/chat/private", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId }),
      });
      setTargetUserId("");
      await loadChats();
    }, "Приватний чат створено або знайдено");
  }

  async function createGroupChat() {
    await runAction(async () => {
      const participantIds = groupParticipants
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
      await authedFetch("/chat/group", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: groupTitle, participantIds }),
      });
      setGroupParticipants("");
      await loadChats();
    }, "Груповий чат створено");
  }

  async function sendMessage() {
    await runAction(async () => {
      if (!activeChatId || !messageText.trim()) return;
      await authedFetch("/chat/message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: activeChatId, content: messageText }),
      });
      setMessageText("");
      await loadMessages(activeChatId);
    });
  }

  async function uploadAndSendFile(file: File) {
    await runAction(async () => {
      if (!activeChatId) throw new Error("Спочатку оберіть чат");
      const formData = new FormData();
      formData.append("file", file);
      const upload = await authedFetch<{ url: string }>("/files/upload", { method: "POST", body: formData });
      await authedFetch("/chat/message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: activeChatId,
          content: `Файл: ${file.name}`,
          fileUrl: upload.url,
        }),
      });
      await loadMessages(activeChatId);
    }, "Файл надіслано");
  }

  function upsertRemoteStream(socketId: string, stream: MediaStream) {
    setRemoteStreams((prev) => {
      const existing = prev.find((item) => item.socketId === socketId);
      if (existing) return prev.map((item) => (item.socketId === socketId ? { ...item, stream } : item));
      return [...prev, { socketId, stream }];
    });
  }

  function removePeer(socketId: string) {
    const connection = peerConnectionsRef.current[socketId];
    if (connection) {
      connection.close();
      delete peerConnectionsRef.current[socketId];
    }
    setRemoteStreams((prev) => prev.filter((item) => item.socketId !== socketId));
  }

  async function createPeerConnection(targetSocketId: string, shouldCreateOffer: boolean) {
    if (!socketRef.current || !localStreamRef.current) return null;
    if (peerConnectionsRef.current[targetSocketId]) return peerConnectionsRef.current[targetSocketId];

    const peerConnection = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
    peerConnectionsRef.current[targetSocketId] = peerConnection;

    localStreamRef.current.getTracks().forEach((track) => {
      peerConnection.addTrack(track, localStreamRef.current!);
    });

    peerConnection.onicecandidate = (event) => {
      if (!event.candidate || !socketRef.current) return;
      socketRef.current.emit("webrtc-ice-candidate", {
        roomId: activeRoomIdRef.current,
        targetSocketId,
        senderUserId: myUserId,
        payload: event.candidate,
      });
    };

    peerConnection.ontrack = (event) => {
      const [stream] = event.streams;
      if (stream) upsertRemoteStream(targetSocketId, stream);
    };

    peerConnection.onconnectionstatechange = () => {
      if (peerConnection.connectionState === "failed" || peerConnection.connectionState === "closed") {
        removePeer(targetSocketId);
      }
    };

    if (shouldCreateOffer) {
      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);
      socketRef.current.emit("webrtc-offer", {
        roomId: activeRoomIdRef.current,
        targetSocketId,
        senderUserId: myUserId,
        payload: offer,
      });
    }

    return peerConnection;
  }

  async function startCall() {
    await runAction(async () => {
      if (!token || !myUserId) throw new Error("Спочатку увійдіть у систему");
      if (inCall) return;
      if (!meetingRoomId.trim()) throw new Error("Вкажіть ID кімнати або використайте токен запрошення");

      const roomId = meetingRoomId.trim();
      activeRoomIdRef.current = roomId;
      await loadMeetingParticipants(roomId);

      const localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      localStreamRef.current = localStream;
      if (localVideoRef.current) localVideoRef.current.srcObject = localStream;

      const socket = io(`${API_BASE}/meetings`, { transports: ["websocket"] });
      socketRef.current = socket;

      socket.on("room-error", (payload: { message: string }) => {
        setStatus(payload.message);
        void endCall();
      });

      socket.on("room-joined", async (payload: { participants: Array<{ socketId: string }>; role?: MeetingRole }) => {
        if (payload.role) setMyRole(payload.role);
        for (const participant of payload.participants) {
          await createPeerConnection(participant.socketId, true);
        }
        setStatus("Підключено до відеокімнати");
      });

      socket.on("participant-joined", async (payload: { socketId: string; userId: string }) => {
        await createPeerConnection(payload.socketId, true);
        setStatus(`До зустрічі приєднався ${shortId(payload.userId)}`);
      });

      socket.on("participant-left", (payload: { socketId: string; userId: string }) => {
        removePeer(payload.socketId);
        setStatus(`Учасник ${shortId(payload.userId)} вийшов із зустрічі`);
      });

      socket.on("force-mute", () => {
        localStreamRef.current?.getAudioTracks().forEach((track) => {
          track.enabled = false;
        });
        setStatus("Мікрофон вимкнено модератором");
      });

      socket.on("moderator-error", (payload: { message: string }) => setStatus(payload.message));
      socket.on("participant-muted", (payload: { targetUserId: string; byUserId: string }) => {
        setStatus(`Учасника ${shortId(payload.targetUserId)} вимкнув ${shortId(payload.byUserId)}`);
      });

      socket.on("webrtc-offer", async (payload: { senderSocketId: string; payload: RTCSessionDescriptionInit }) => {
        const pc = await createPeerConnection(payload.senderSocketId, false);
        if (!pc) return;
        await pc.setRemoteDescription(new RTCSessionDescription(payload.payload));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit("webrtc-answer", {
          roomId: activeRoomIdRef.current,
          targetSocketId: payload.senderSocketId,
          senderUserId: myUserId,
          payload: answer,
        });
      });

      socket.on("webrtc-answer", async (payload: { senderSocketId: string; payload: RTCSessionDescriptionInit }) => {
        const pc = peerConnectionsRef.current[payload.senderSocketId];
        if (pc) await pc.setRemoteDescription(new RTCSessionDescription(payload.payload));
      });

      socket.on("webrtc-ice-candidate", async (payload: { senderSocketId: string; payload: RTCIceCandidateInit }) => {
        const pc = peerConnectionsRef.current[payload.senderSocketId];
        if (pc) await pc.addIceCandidate(new RTCIceCandidate(payload.payload));
      });

      socket.on("screen-share-started", (payload: { userId: string }) => {
        setStatus(`Учасник ${shortId(payload.userId)} почав демонстрацію екрана`);
      });
      socket.on("screen-share-stopped", (payload: { userId: string }) => {
        setStatus(`Учасник ${shortId(payload.userId)} завершив демонстрацію екрана`);
      });

      socket.emit("join-room", { roomId, userId: myUserId });
      setInCall(true);
    });
  }

  async function endCall() {
    Object.values(peerConnectionsRef.current).forEach((pc) => pc.close());
    peerConnectionsRef.current = {};
    setRemoteStreams([]);
    socketRef.current?.disconnect();
    socketRef.current = null;
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    screenStreamRef.current?.getTracks().forEach((track) => track.stop());
    screenStreamRef.current = null;
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    setIsScreenSharing(false);
    setInCall(false);
    setMyRole("");
    activeRoomIdRef.current = "";
  }

  async function shareScreen() {
    await runAction(async () => {
      if (!inCall || !socketRef.current || !localStreamRef.current) return;
      if (isScreenSharing) {
        screenStreamRef.current?.getTracks().forEach((track) => track.stop());
        return;
      }

      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const displayTrack = displayStream.getVideoTracks()[0];
      screenStreamRef.current = displayStream;

      Object.values(peerConnectionsRef.current).forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === "video");
        if (sender) void sender.replaceTrack(displayTrack);
      });

      if (localVideoRef.current) localVideoRef.current.srcObject = displayStream;
      setIsScreenSharing(true);
      socketRef.current.emit("screen-share-started", { roomId: activeRoomIdRef.current, userId: myUserId });

      displayTrack.onended = () => {
        const cameraTrack = localStreamRef.current?.getVideoTracks()[0] ?? null;
        Object.values(peerConnectionsRef.current).forEach((pc) => {
          const sender = pc.getSenders().find((s) => s.track?.kind === "video");
          if (sender && cameraTrack) void sender.replaceTrack(cameraTrack);
        });
        if (localVideoRef.current && localStreamRef.current) localVideoRef.current.srcObject = localStreamRef.current;
        setIsScreenSharing(false);
        socketRef.current?.emit("screen-share-stopped", { roomId: activeRoomIdRef.current, userId: myUserId });
      };
    });
  }

  async function startMeetingRecording() {
    await runAction(async () => {
      const id = activeRoomIdRef.current || meetingRoomId.trim();
      if (!id) throw new Error("Оберіть або відкрийте кімнату зустрічі");
      await authedFetch(`/meetings/${id}/recording/start`, { method: "POST" });
      await loadRecordingsForRoom();
    }, "Серверний запис розпочато");
  }

  async function stopMeetingRecording() {
    await runAction(async () => {
      const id = activeRoomIdRef.current || meetingRoomId.trim();
      if (!id) throw new Error("Оберіть або відкрийте кімнату зустрічі");
      await authedFetch(`/meetings/${id}/recording/stop`, { method: "POST" });
      await loadRecordingsForRoom();
    }, "Запис зупинено та передано у файлове сховище");
  }

  async function copyText(text: string, label: string) {
    await navigator.clipboard.writeText(text);
    setStatus(`${label} скопійовано`);
  }

  return (
    <main className="app-shell">
      <header className="hero">
        <div>
          <p className="eyebrow">TeamsAnalog</p>
          <h1>Корпоративна комунікація для чатів, зустрічей і файлів</h1>
          <p className="hero-copy">
            Один робочий простір для приватних і групових чатів, планування відеоконференцій до 30 учасників,
            демонстрації матеріалів, запрошень і записів.
          </p>
        </div>
        <div className="session-card">
          <span>Поточний користувач</span>
          <strong>{myEmail || "Не авторизовано"}</strong>
          <code>{myUserId || "ID з'явиться після входу"}</code>
        </div>
      </header>

      <section className="status-bar">
        <span className={token ? "status-dot online" : "status-dot"} />
        <strong>{status}</strong>
      </section>

      <section className="panel auth-panel">
        <div>
          <h2>Авторизація</h2>
          <p>Створіть користувача або увійдіть, щоб отримати доступ до чатів і зустрічей.</p>
        </div>
        <form className="auth-form" onSubmit={register}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ім'я" />
          <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" />
          <input value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Пароль" type="password" />
          <button type="submit">Реєстрація</button>
          <button type="button" className="secondary" onClick={login}>
            Увійти
          </button>
        </form>
      </section>

      <div className="workspace-grid">
        <section className="panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Планування</p>
              <h2>Зустрічі та запрошення</h2>
            </div>
            <button className="ghost" onClick={() => void loadMeetings()} disabled={!token}>
              Оновити
            </button>
          </div>

          <div className="form-grid">
            <input value={meetingTitle} onChange={(e) => setMeetingTitle(e.target.value)} placeholder="Назва зустрічі" />
            <input type="datetime-local" value={meetingStart} onChange={(e) => setMeetingStart(e.target.value)} />
            <select value={meetingTimezone} onChange={(e) => setMeetingTimezone(e.target.value)}>
              {TIMEZONES.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={15}
              step={5}
              value={meetingDuration}
              onChange={(e) => setMeetingDuration(Number(e.target.value))}
              aria-label="Тривалість у хвилинах"
            />
          </div>

          <textarea
            value={meetingInvitedIds}
            onChange={(e) => setMeetingInvitedIds(e.target.value)}
            placeholder="UUID учасників через кому. Організатор додається автоматично; разом до 30 учасників."
          />

          <label className="checkbox-row">
            <input type="checkbox" checked={meetingRecorded} onChange={(e) => setMeetingRecorded(e.target.checked)} />
            Запланувати із записом
          </label>

          <button onClick={() => void scheduleMeeting()} disabled={!token}>
            Запланувати зустріч
          </button>

          <div className="list-stack">
            {meetings.map((meeting) => (
              <article className="meeting-row" key={meeting.id}>
                <div>
                  <strong>{meeting.title}</strong>
                  <span>
                    {formatMeetingTime(meeting.startTimeLocal, meeting.timezone)} · {meeting.durationMinutes} хв ·{" "}
                    {meeting.isRecorded ? "із записом" : "без запису"}
                  </span>
                </div>
                <div className="row-actions">
                  <button
                    className="secondary"
                    type="button"
                    onClick={() => {
                      setMeetingRoomId(meeting.roomId);
                      void loadMeetingParticipants(meeting.roomId);
                    }}
                  >
                    Відкрити
                  </button>
                  <button className="ghost" type="button" onClick={() => void copyText(meeting.inviteLink, "Посилання")}>
                    Копіювати лінк
                  </button>
                </div>
              </article>
            ))}
            {meetings.length === 0 && <p className="empty-state">Заплановані зустрічі з'являться тут.</p>}
          </div>
        </section>

        <section className="panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Відео</p>
              <h2>Конференція до 30 учасників</h2>
            </div>
            <span className="capacity-pill">{1 + remoteStreams.length}/30</span>
          </div>

          <div className="join-row">
            <input
              value={meetingRoomId}
              onChange={(e) => setMeetingRoomId(e.target.value)}
              placeholder="ID кімнати зустрічі"
            />
            <button className="ghost" onClick={() => void copyText(meetingRoomId, "ID кімнати")} disabled={!meetingRoomId}>
              Copy
            </button>
          </div>

          <div className="join-row">
            <input
              value={inviteTokenInput}
              onChange={(e) => setInviteTokenInput(e.target.value)}
              placeholder="Токен із /join/..."
            />
            <button className="secondary" onClick={() => void resolveInviteByToken()}>
              Застосувати
            </button>
          </div>

          <div className="call-actions">
            <button onClick={() => void startCall()} disabled={inCall || !token}>
              Почати дзвінок
            </button>
            <button className="secondary" onClick={() => void endCall()} disabled={!inCall}>
              Завершити
            </button>
            <button className="secondary" onClick={() => void shareScreen()} disabled={!inCall}>
              {isScreenSharing ? "Зупинити демонстрацію" : "Демонстрація екрана"}
            </button>
          </div>

          <div className="video-grid">
            <VideoTile title="Мій потік" muted videoRef={localVideoRef} active={inCall} />
            {remoteStreams.map((item) => (
              <RemoteVideo key={item.socketId} stream={item.stream} title={`Учасник ${item.socketId.slice(0, 6)}`} />
            ))}
          </div>

          <div className="participants">
            <div className="section-heading compact">
              <h3>Учасники зустрічі</h3>
              <span>Роль: {myRole || "-"}</span>
            </div>
            {meetingParticipants.map((participant) => (
              <div className="participant-row" key={participant.userId}>
                <span>{participant.name || participant.email || shortId(participant.userId)}</span>
                <code>{participant.role}</code>
              </div>
            ))}
            {meetingParticipants.length === 0 && <p className="empty-state">Оберіть зустріч, щоб побачити учасників.</p>}
          </div>
        </section>
      </div>

      <div className="workspace-grid">
        <section className="panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Листування</p>
              <h2>Загальні та приватні чати</h2>
            </div>
            <button className="ghost" onClick={() => void loadChats()} disabled={!token}>
              Оновити
            </button>
          </div>

          <div className="chat-create">
            <input
              value={targetUserId}
              onChange={(e) => setTargetUserId(e.target.value)}
              placeholder="UUID користувача для приватного чату"
            />
            <button className="secondary" onClick={() => void createPrivateChat()} disabled={!token}>
              Приватний
            </button>
          </div>

          <div className="chat-create">
            <input value={groupTitle} onChange={(e) => setGroupTitle(e.target.value)} placeholder="Назва групи" />
            <input
              value={groupParticipants}
              onChange={(e) => setGroupParticipants(e.target.value)}
              placeholder="UUID учасників через кому"
            />
            <button className="secondary" onClick={() => void createGroupChat()} disabled={!token}>
              Груповий
            </button>
          </div>

          <div className="chat-layout">
            <div className="chat-list">
              {chats.map((chat) => (
                <button
                  className={chat.id === activeChatId ? "chat-item active" : "chat-item"}
                  key={chat.id}
                  onClick={() => void openChat(chat)}
                >
                  <strong>{chat.title || (chat.type === "private" ? "Приватний чат" : "Груповий чат")}</strong>
                  <span>{chat.type === "private" ? "private" : "group"} · {shortId(chat.id)}</span>
                </button>
              ))}
              {chats.length === 0 && <p className="empty-state">Після входу створіть або відкрийте чат.</p>}
            </div>

            <div className="messages-panel">
              <div className="messages-title">
                <strong>{activeChat?.title || "Повідомлення"}</strong>
                <span>{messages.length} повідомлень</span>
              </div>
              <div className="messages-list">
                {messages.map((message) => (
                  <article className="message" key={message.id}>
                    <span>{message.sender?.name || message.sender?.email || "Користувач"}</span>
                    <p>{message.content}</p>
                    {message.fileUrl && (
                      <a href={message.fileUrl} target="_blank" rel="noreferrer">
                        Відкрити файл
                      </a>
                    )}
                  </article>
                ))}
                {messages.length === 0 && <p className="empty-state">Оберіть чат і почніть листування.</p>}
              </div>
              <div className="composer">
                <input
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void sendMessage();
                  }}
                  placeholder="Напишіть повідомлення"
                />
                <button onClick={() => void sendMessage()} disabled={!activeChatId}>
                  Надіслати
                </button>
                <label className="file-button">
                  Файл
                  <input
                    type="file"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void uploadAndSendFile(file);
                      e.currentTarget.value = "";
                    }}
                  />
                </label>
              </div>
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Модерація</p>
              <h2>Запис і керування зустріччю</h2>
            </div>
            <span className="capacity-pill">{canModerate ? "admin/moderator" : "guest"}</span>
          </div>

          <div className="moderation-block">
            <h3>Мікрофони</h3>
            <div className="join-row">
              <input
                value={muteTargetUserId}
                onChange={(e) => setMuteTargetUserId(e.target.value)}
                placeholder="UUID учасника"
                disabled={!canModerate}
              />
              <button
                className="secondary"
                disabled={!canModerate || !inCall}
                onClick={() => {
                  const roomId = activeRoomIdRef.current || meetingRoomId.trim();
                  if (!socketRef.current || !roomId || !muteTargetUserId.trim()) return;
                  socketRef.current.emit("moderator-mute", { roomId, targetUserId: muteTargetUserId.trim() });
                }}
              >
                Вимкнути
              </button>
            </div>
          </div>

          <div className="moderation-block">
            <h3>Записи зустрічей</h3>
            <div className="call-actions">
              <button onClick={() => void startMeetingRecording()} disabled={!canModerate}>
                Почати запис
              </button>
              <button className="secondary" onClick={() => void stopMeetingRecording()} disabled={!canModerate}>
                Зупинити
              </button>
              <button className="ghost" onClick={() => void loadRecordingsForRoom()} disabled={!token || !meetingRoomId}>
                Оновити
              </button>
            </div>
            <div className="list-stack">
              {recordings.map((recording) => (
                <article className="recording-row" key={recording.id}>
                  <div>
                    <strong>{recording.status}</strong>
                    <span>{new Date(recording.startedAt).toLocaleString("uk-UA")}</span>
                    {recording.errorMessage && <small>{recording.errorMessage}</small>}
                  </div>
                  {recording.fileUrl && (
                    <a href={recording.fileUrl} target="_blank" rel="noreferrer">
                      Файл
                    </a>
                  )}
                </article>
              ))}
              {recordings.length === 0 && <p className="empty-state">Записи для кімнати з'являться після старту запису.</p>}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

function VideoTile({
  title,
  videoRef,
  muted,
  active,
}: {
  title: string;
  videoRef: React.RefObject<HTMLVideoElement>;
  muted?: boolean;
  active?: boolean;
}) {
  return (
    <div className="video-tile">
      <video ref={videoRef} autoPlay playsInline muted={muted} />
      <span>{title}</span>
      {!active && <div className="video-placeholder">Очікування підключення</div>}
    </div>
  );
}

function RemoteVideo({ stream, title }: { stream: MediaStream; title: string }) {
  const ref = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);

  return (
    <div className="video-tile">
      <video ref={ref} autoPlay playsInline />
      <span>{title}</span>
    </div>
  );
}
