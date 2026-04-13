import { FormEvent, useEffect, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";

type Chat = { id: string; type: "private" | "group"; title?: string | null };
type Message = { id: string; content: string; fileUrl?: string | null; sender?: { email?: string }; createdAt: string };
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
};
type MeetingRole = "admin" | "moderator" | "guest" | "";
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

export function App() {
  const [email, setEmail] = useState("demo@teamsanalog.local");
  const [name, setName] = useState("Demo User");
  const [password, setPassword] = useState("123456");
  const [token, setToken] = useState<string>("");
  const [myUserId, setMyUserId] = useState<string>("");
  const [chats, setChats] = useState<Chat[]>([]);
  const [activeChatId, setActiveChatId] = useState<string>("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [messageText, setMessageText] = useState("");
  const [targetUserId, setTargetUserId] = useState("");
  const [groupTitle, setGroupTitle] = useState("Командний канал");
  const [groupParticipants, setGroupParticipants] = useState("");
  const [status, setStatus] = useState("");
  const [meetings, setMeetings] = useState<ScheduledMeeting[]>([]);
  const [meetingTitle, setMeetingTitle] = useState("Планування спринту");
  const [meetingStart, setMeetingStart] = useState("");
  const [meetingTimezone, setMeetingTimezone] = useState("Europe/Kyiv");
  const [meetingDuration, setMeetingDuration] = useState(30);
  const [meetingRecorded, setMeetingRecorded] = useState(false);
  const [meetingInvitedIds, setMeetingInvitedIds] = useState("");
  const [inviteTokenInput, setInviteTokenInput] = useState("");
  const [meetingRoomId, setMeetingRoomId] = useState("");
  const [inCall, setInCall] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [remoteStreams, setRemoteStreams] = useState<RemoteStream[]>([]);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const peerConnectionsRef = useRef<Record<string, RTCPeerConnection>>({});
  const activeRoomIdRef = useRef("");
  const [myRole, setMyRole] = useState<MeetingRole>("");
  const [muteTargetUserId, setMuteTargetUserId] = useState("");
  const [recordings, setRecordings] = useState<RecordingRow[]>([]);

  async function authRequest(path: string, method: "POST", body: unknown): Promise<AuthResponse> {
    const response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(await response.text());
    }
    return response.json() as Promise<AuthResponse>;
  }

  async function register(e: FormEvent) {
    e.preventDefault();
    const data = await authRequest("/auth/register", "POST", { name, email, password });
    setToken(data.accessToken);
    setMyUserId(data.user.id);
    setStatus(`Зареєстровано: ${data.user.email}`);
  }

  async function login() {
    const data = await authRequest("/auth/login", "POST", { email, password });
    setToken(data.accessToken);
    setMyUserId(data.user.id);
    setStatus(`Вхід виконано: ${data.user.email}`);
  }

  async function authedFetch<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init?.headers ?? {}),
      },
    });
    if (!response.ok) {
      throw new Error(await response.text());
    }
    return response.json() as Promise<T>;
  }

  async function loadChats() {
    const data = await authedFetch<Chat[]>("/chat");
    setChats(data);
  }

  async function loadMeetings() {
    const data = await authedFetch<ScheduledMeeting[]>("/meetings");
    setMeetings(data);
  }

  async function loadRecordingsForRoom() {
    const id = activeRoomIdRef.current || meetingRoomId.trim();
    if (!id || !token) return;
    const data = await authedFetch<RecordingRow[]>(`/meetings/${id}/recordings`);
    setRecordings(data);
  }

  async function startMeetingRecording() {
    const id = activeRoomIdRef.current || meetingRoomId.trim();
    if (!id) return;
    await authedFetch(`/meetings/${id}/recording/start`, { method: "POST" });
    setStatus("Серверний запис розпочато (lavfi → FFmpeg → MinIO після зупинки)");
    await loadRecordingsForRoom();
  }

  async function stopMeetingRecording() {
    const id = activeRoomIdRef.current || meetingRoomId.trim();
    if (!id) return;
    await authedFetch(`/meetings/${id}/recording/stop`, { method: "POST" });
    setStatus("Запис зупинено, файл завантажено в сховище (якщо ffmpeg доступний)");
    await loadRecordingsForRoom();
  }

  async function scheduleMeeting() {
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
    setStatus("Зустріч заплановано, запрошення надіслано (email/push — див. лог бекенду без SMTP)");
    await loadMeetings();
  }

  async function resolveInviteByToken() {
    if (!inviteTokenInput.trim()) return;
    const response = await fetch(`${API_BASE}/meetings/invite/${encodeURIComponent(inviteTokenInput.trim())}`);
    if (!response.ok) {
      setStatus(await response.text());
      return;
    }
    const data = (await response.json()) as { roomId: string; title: string };
    setMeetingRoomId(data.roomId);
    setStatus(`Кімната для «${data.title}»: ${data.roomId}`);
  }

  async function loadMessages(chatId: string) {
    const data = await authedFetch<Message[]>(`/chat/${chatId}/messages`);
    setMessages(data);
  }

  async function createPrivateChat() {
    await authedFetch("/chat/private", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetUserId }),
    });
    setStatus("Приватний чат створено/знайдено");
    await loadChats();
  }

  async function createGroupChat() {
    const participantIds = groupParticipants
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    await authedFetch("/chat/group", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: groupTitle, participantIds }),
    });
    setStatus("Груповий чат створено");
    await loadChats();
  }

  async function sendMessage() {
    if (!activeChatId || !messageText.trim()) return;
    await authedFetch("/chat/message", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId: activeChatId, content: messageText }),
    });
    setMessageText("");
    await loadMessages(activeChatId);
  }

  async function uploadAndSendFile(file: File) {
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
  }

  useEffect(() => {
    if (!token) return;
    void loadChats();
    void loadMeetings();
  }, [token]);

  function upsertRemoteStream(socketId: string, stream: MediaStream) {
    setRemoteStreams((prev) => {
      const existing = prev.find((item) => item.socketId === socketId);
      if (existing) {
        return prev.map((item) => (item.socketId === socketId ? { ...item, stream } : item));
      }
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
    if (peerConnectionsRef.current[targetSocketId]) {
      return peerConnectionsRef.current[targetSocketId];
    }

    const peerConnection = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });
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
      if (stream) {
        upsertRemoteStream(targetSocketId, stream);
      }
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
    if (!token || !myUserId) {
      setStatus("Спочатку авторизуйтесь");
      return;
    }
    if (inCall) return;
    if (!meetingRoomId.trim()) {
      setStatus("Вкажіть ID кімнати (запланована зустріч або токен запрошення)");
      return;
    }

    const roomId = meetingRoomId.trim();
    activeRoomIdRef.current = roomId;

    const localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    localStreamRef.current = localStream;
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localStream;
    }

    const socket = io(`${API_BASE}/meetings`, { transports: ["websocket"] });
    socketRef.current = socket;

    socket.on("room-error", (payload: { message: string }) => {
      setStatus(payload.message);
      void endCall();
    });

    socket.on(
      "room-joined",
      async (payload: { participants: Array<{ socketId: string }>; role?: MeetingRole }) => {
        if (payload.role) setMyRole(payload.role);
        for (const participant of payload.participants) {
          await createPeerConnection(participant.socketId, true);
        }
        setStatus("Підключено до відеокімнати");
      },
    );

    socket.on("participant-joined", async (payload: { socketId: string }) => {
      await createPeerConnection(payload.socketId, true);
    });

    socket.on("participant-left", (payload: { socketId: string }) => {
      removePeer(payload.socketId);
    });

    socket.on("force-mute", () => {
      localStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
      setStatus("Мікрофон вимкнено модератором");
    });

    socket.on("moderator-error", (payload: { message: string }) => {
      setStatus(payload.message);
    });

    socket.on("participant-muted", (payload: { targetUserId: string; byUserId: string }) => {
      setStatus(`Користувач ${payload.targetUserId.slice(0, 8)}… отримав mute від ${payload.byUserId.slice(0, 8)}…`);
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
      if (!pc) return;
      await pc.setRemoteDescription(new RTCSessionDescription(payload.payload));
    });

    socket.on("webrtc-ice-candidate", async (payload: { senderSocketId: string; payload: RTCIceCandidateInit }) => {
      const pc = peerConnectionsRef.current[payload.senderSocketId];
      if (!pc) return;
      await pc.addIceCandidate(new RTCIceCandidate(payload.payload));
    });

    socket.on("screen-share-started", (payload: { userId: string }) => {
      setStatus(`Користувач ${payload.userId} почав демонстрацію екрана`);
    });
    socket.on("screen-share-stopped", (payload: { userId: string }) => {
      setStatus(`Користувач ${payload.userId} зупинив демонстрацію екрана`);
    });

    socket.emit("join-room", { roomId: meetingRoomId.trim(), userId: myUserId });
    setInCall(true);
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
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
    setIsScreenSharing(false);
    setInCall(false);
    setMyRole("");
    activeRoomIdRef.current = "";
  }

  async function shareScreen() {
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
      if (sender) {
        void sender.replaceTrack(displayTrack);
      }
    });

    if (localVideoRef.current) {
      localVideoRef.current.srcObject = displayStream;
    }
    setIsScreenSharing(true);
    socketRef.current.emit("screen-share-started", { roomId: activeRoomIdRef.current, userId: myUserId });

    displayTrack.onended = () => {
      const cameraTrack = localStreamRef.current?.getVideoTracks()[0] ?? null;
      Object.values(peerConnectionsRef.current).forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === "video");
        if (sender && cameraTrack) {
          void sender.replaceTrack(cameraTrack);
        }
      });
      if (localVideoRef.current && localStreamRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
      setIsScreenSharing(false);
      socketRef.current?.emit("screen-share-stopped", { roomId: activeRoomIdRef.current, userId: myUserId });
    };
  }

  return (
    <main style={{ fontFamily: "Arial, sans-serif", maxWidth: 1080, margin: "0 auto", padding: 24 }}>
      <h1>TeamsAnalog — етапи 1–3</h1>
      <p>Чати, файли, відео, календар зустрічей і запрошення.</p>
      <small>ID поточного користувача: {myUserId || "-"}</small>

      <section style={{ marginTop: 24 }}>
        <h2>Авторизація</h2>
        <form onSubmit={register}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ім'я" />
          <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" style={{ marginLeft: 8 }} />
          <input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Пароль"
            type="password"
            style={{ marginLeft: 8 }}
          />
          <button type="submit" style={{ marginLeft: 8 }}>
            Реєстрація
          </button>
          <button type="button" onClick={login} style={{ marginLeft: 8 }}>
            Логін
          </button>
        </form>
        <p>{status}</p>
      </section>

      <section style={{ marginTop: 24 }}>
        <h2>Створення чатів</h2>
        <div>
          <input
            value={targetUserId}
            onChange={(e) => setTargetUserId(e.target.value)}
            placeholder="User ID для приватного чату"
            style={{ width: 320 }}
          />
          <button onClick={createPrivateChat} style={{ marginLeft: 8 }}>
            Приватний чат
          </button>
        </div>
        <div style={{ marginTop: 8 }}>
          <input value={groupTitle} onChange={(e) => setGroupTitle(e.target.value)} placeholder="Назва групи" />
          <input
            value={groupParticipants}
            onChange={(e) => setGroupParticipants(e.target.value)}
            placeholder="ID учасників через кому"
            style={{ marginLeft: 8, width: 320 }}
          />
          <button onClick={createGroupChat} style={{ marginLeft: 8 }}>
            Груповий чат
          </button>
          <button onClick={loadChats} style={{ marginLeft: 8 }}>
            Оновити чати
          </button>
        </div>
      </section>

      <section style={{ marginTop: 24 }}>
        <h2>Чати</h2>
        <div style={{ display: "flex", gap: 16 }}>
          <div style={{ width: 320 }}>
            {chats.map((chat) => (
              <button
                key={chat.id}
                onClick={async () => {
                  setActiveChatId(chat.id);
                  await loadMessages(chat.id);
                }}
                style={{ display: "block", width: "100%", marginBottom: 8, textAlign: "left" }}
              >
                [{chat.type}] {chat.title ?? chat.id}
              </button>
            ))}
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12, minHeight: 260 }}>
              {messages.map((m) => (
                <p key={m.id}>
                  <b>{m.sender?.email ?? "user"}:</b> {m.content}
                  {m.fileUrl ? (
                    <>
                      {" "}
                      <a href={m.fileUrl} target="_blank" rel="noreferrer">
                        файл
                      </a>
                    </>
                  ) : null}
                </p>
              ))}
            </div>
            <div style={{ marginTop: 8 }}>
              <input
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                placeholder="Текст повідомлення"
                style={{ width: "65%" }}
              />
              <button onClick={sendMessage} style={{ marginLeft: 8 }}>
                Надіслати
              </button>
              <input
                type="file"
                style={{ marginLeft: 8 }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file && activeChatId) {
                    void uploadAndSendFile(file);
                  }
                }}
              />
            </div>
          </div>
        </div>
      </section>

      <section style={{ marginTop: 24 }}>
        <h2>Планування та запрошення (Етап 3)</h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <input value={meetingTitle} onChange={(e) => setMeetingTitle(e.target.value)} placeholder="Назва" />
          <input type="datetime-local" value={meetingStart} onChange={(e) => setMeetingStart(e.target.value)} />
          <select value={meetingTimezone} onChange={(e) => setMeetingTimezone(e.target.value)}>
            {TIMEZONES.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={15}
            step={5}
            value={meetingDuration}
            onChange={(e) => setMeetingDuration(Number(e.target.value))}
            style={{ width: 80 }}
          />
          <label>
            <input type="checkbox" checked={meetingRecorded} onChange={(e) => setMeetingRecorded(e.target.checked)} />{" "}
            Запис
          </label>
        </div>
        <div style={{ marginTop: 8 }}>
          <input
            value={meetingInvitedIds}
            onChange={(e) => setMeetingInvitedIds(e.target.value)}
            placeholder="UUID запрошених через кому"
            style={{ width: "100%", maxWidth: 560 }}
          />
        </div>
        <div style={{ marginTop: 8 }}>
          <button type="button" onClick={() => void scheduleMeeting()}>
            Запланувати зустріч
          </button>
          <button type="button" style={{ marginLeft: 8 }} onClick={() => void loadMeetings()}>
            Оновити список зустрічей
          </button>
        </div>
        <ul>
          {meetings.map((m) => (
            <li key={m.id}>
              <strong>{m.title}</strong> — {m.startTimeLocal ?? m.id}{" "}
              <button type="button" onClick={() => setMeetingRoomId(m.roomId)}>
                Кімната для відео
              </button>{" "}
              <a href={m.inviteLink} target="_blank" rel="noreferrer">
                посилання запрошення
              </a>
            </li>
          ))}
        </ul>
        <div style={{ marginTop: 12 }}>
          <input
            value={inviteTokenInput}
            onChange={(e) => setInviteTokenInput(e.target.value)}
            placeholder="Токен з посилання /join/…"
            style={{ width: 280 }}
          />
          <button type="button" style={{ marginLeft: 8 }} onClick={() => void resolveInviteByToken()}>
            Застосувати токен
          </button>
        </div>
      </section>

      <section style={{ marginTop: 24 }}>
        <h2>Відеоконференція (Етап 2)</h2>
        <input
          value={meetingRoomId}
          onChange={(e) => setMeetingRoomId(e.target.value)}
          placeholder="ID кімнати (UUID зустрічі)"
          style={{ width: 320 }}
        />
        <button onClick={startCall} style={{ marginLeft: 8 }} disabled={inCall}>
          Почати дзвінок
        </button>
        <button onClick={endCall} style={{ marginLeft: 8 }} disabled={!inCall}>
          Завершити
        </button>
        <button onClick={shareScreen} style={{ marginLeft: 8 }} disabled={!inCall}>
          {isScreenSharing ? "Зупинити демонстрацію" : "Демонстрація екрана"}
        </button>
        <small style={{ marginLeft: 12 }}>Ліміт кімнати: 30 учасників</small>
        <p style={{ marginTop: 8 }}>
          <strong>Роль у кімнаті:</strong> {myRole || "—"}{" "}
          <small>(лише учасники зустрічі з БД можуть увійти)</small>
        </p>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(200px, 1fr))", gap: 12, marginTop: 12 }}>
          <div>
            <p>Мій потік</p>
            <video ref={localVideoRef} autoPlay playsInline muted style={{ width: "100%", background: "#111" }} />
          </div>
          {remoteStreams.map((item) => (
            <RemoteVideo key={item.socketId} stream={item.stream} title={`Учасник ${item.socketId.slice(0, 6)}`} />
          ))}
        </div>
      </section>

      <section style={{ marginTop: 24 }}>
        <h2>Модерація та запис (Етап 4)</h2>
        <p>
          Адміністратор і модератор можуть надсилати <code>moderator-mute</code> іншому учаснику; у клієнта спрацьовує{" "}
          <code>force-mute</code> (вимкнення локального аудіо).
        </p>
        {(myRole === "admin" || myRole === "moderator") && (
          <div style={{ marginTop: 8 }}>
            <input
              value={muteTargetUserId}
              onChange={(e) => setMuteTargetUserId(e.target.value)}
              placeholder="UUID учасника для mute"
              style={{ width: 320 }}
            />
            <button
              type="button"
              style={{ marginLeft: 8 }}
              onClick={() => {
                const rid = activeRoomIdRef.current || meetingRoomId.trim();
                if (!socketRef.current || !rid || !muteTargetUserId.trim()) return;
                socketRef.current.emit("moderator-mute", {
                  roomId: rid,
                  targetUserId: muteTargetUserId.trim(),
                });
              }}
            >
              Вимкнути мікрофон учаснику
            </button>
          </div>
        )}
        {(myRole === "admin" || myRole === "moderator") && (
          <div style={{ marginTop: 12 }}>
            <button type="button" onClick={() => void startMeetingRecording()}>
              Почати серверний запис (FFmpeg lavfi)
            </button>
            <button type="button" style={{ marginLeft: 8 }} onClick={() => void stopMeetingRecording()}>
              Зупинити запис і завантажити в MinIO
            </button>
            <button type="button" style={{ marginLeft: 8 }} onClick={() => void loadRecordingsForRoom()}>
              Оновити список записів
            </button>
            <p style={{ marginTop: 8, fontSize: 13 }}>
              Реальний запис зустрічі з браузерів потребує SFU (LiveKit/mediasoup); тут демонструється пайплайн FFmpeg → файл →
              S3/MinIO.
            </p>
            <ul>
              {recordings.map((r) => (
                <li key={r.id}>
                  {r.status} — {new Date(r.startedAt).toLocaleString()}
                  {r.fileUrl ? (
                    <>
                      {" "}
                      <a href={r.fileUrl} target="_blank" rel="noreferrer">
                        файл
                      </a>
                    </>
                  ) : null}
                  {r.errorMessage ? <span> ({r.errorMessage})</span> : null}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p style={{ marginTop: 12, fontSize: 13 }}>
          API ролей: <code>PATCH /meetings/:meetingId/participants/:userId</code> з тілом{" "}
          <code>{"{ \"role\": \"moderator\" | \"guest\" }"}</code> (лише admin).
        </p>
      </section>
    </main>
  );
}

function RemoteVideo({ stream, title }: { stream: MediaStream; title: string }) {
  const ref = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (ref.current) {
      ref.current.srcObject = stream;
    }
  }, [stream]);

  return (
    <div>
      <p>{title}</p>
      <video ref={ref} autoPlay playsInline style={{ width: "100%", background: "#111" }} />
    </div>
  );
}
