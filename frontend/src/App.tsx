import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";
import "./App.css";

type Chat = { id: string; type: "private" | "group"; title?: string | null };
type Message = {
  id: string;
  content: string;
  fileUrl?: string | null;
  sender?: { email?: string; name?: string };
};
type AuthResponse = { accessToken: string; user: { id: string; name: string; email: string } };
type ScheduledMeeting = {
  id: string;
  title: string;
  startTimeLocal: string | null;
  timezone: string;
  inviteLink: string;
  roomId: string;
  durationMinutes: number;
  isRecorded?: boolean;
  allowOpenJoin?: boolean;
  creatorId: string;
  joinCode?: string;
};
type MeetingDetails = {
  id: string;
  title: string;
  startTimeLocal: string | null;
  timezone: string;
  roomId: string;
  allowOpenJoin: boolean;
  creatorId: string;
  isCreator: boolean;
  isParticipant: boolean;
  joinCode?: string;
};
type DirectoryUser = { id: string; name: string; email: string };
type RemoteStream = { socketId: string; stream: MediaStream };
type MeetingParticipant = { userId: string; email?: string; name?: string; role: "admin" | "guest" };
type RecordingRow = {
  id: string;
  status: string;
  fileUrl?: string | null;
  startedAt: string;
  errorMessage?: string | null;
};

const API_BASE = "http://localhost:3001";
const TIMEZONES = ["Europe/Kyiv", "Europe/Warsaw", "UTC", "America/New_York"];

function getMeetingRouteId(pathname: string) {
  const match = pathname.match(/^\/meetings\/([a-f0-9-]{36})$/i);
  return match?.[1] ?? "";
}

function nextHourLocalIso() {
  const d = new Date();
  d.setHours(d.getHours() + 1, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseInvitedUserIds(raw: string) {
  return raw
    .split(",")
    .map((id) => id.trim())
    .filter((id) => UUID_RE.test(id));
}

export function App() {
  const [email, setEmail] = useState("demo@teamsanalog.local");
  const [name, setName] = useState("Demo User");
  const [password, setPassword] = useState("123456");
  const [token, setToken] = useState("");
  const [myUserId, setMyUserId] = useState("");
  const [myEmail, setMyEmail] = useState("");
  const [status, setStatus] = useState("Ready");
  const [pathname, setPathname] = useState(window.location.pathname);

  const [meetings, setMeetings] = useState<ScheduledMeeting[]>([]);
  const [meetingTitle, setMeetingTitle] = useState("Sprint planning");
  const [meetingStart, setMeetingStart] = useState(nextHourLocalIso);
  const [meetingTimezone, setMeetingTimezone] = useState("Europe/Kyiv");
  const [meetingDuration, setMeetingDuration] = useState(30);
  const [meetingRecorded, setMeetingRecorded] = useState(false);
  const [meetingAllowOpenJoin, setMeetingAllowOpenJoin] = useState(true);
  const [meetingInvitedIds, setMeetingInvitedIds] = useState("");
  const [meetingInvitedUserIds, setMeetingInvitedUserIds] = useState<string[]>([]);
  const [recordings, setRecordings] = useState<RecordingRow[]>([]);
  const [selectedMeetingIdForRecords, setSelectedMeetingIdForRecords] = useState("");

  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [userSearchResults, setUserSearchResults] = useState<DirectoryUser[]>([]);
  const [userSearchLoading, setUserSearchLoading] = useState(false);
  const [userSearch, setUserSearch] = useState("");
  const [meetingDetails, setMeetingDetails] = useState<MeetingDetails | null>(null);
  const [guestAccessCode, setGuestAccessCode] = useState("");
  const [homeJoinCode, setHomeJoinCode] = useState("");
  const joinAccessCodeRef = useRef("");
  const [privateTargetUserId, setPrivateTargetUserId] = useState("");
  const [groupTitle, setGroupTitle] = useState("Team room");
  const [groupParticipantIds, setGroupParticipantIds] = useState<string[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [activeChatId, setActiveChatId] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [messageText, setMessageText] = useState("");

  const [inCall, setInCall] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isMicOn, setIsMicOn] = useState(true);
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [myRole, setMyRole] = useState<"admin" | "guest" | "">("");
  const [meetingParticipants, setMeetingParticipants] = useState<MeetingParticipant[]>([]);
  const [remoteStreams, setRemoteStreams] = useState<RemoteStream[]>([]);

  const meetingRouteId = getMeetingRouteId(pathname);
  const selectedMeeting = useMemo(
    () => meetings.find((m) => m.id === meetingRouteId || m.roomId === meetingRouteId),
    [meetings, meetingRouteId],
  );
  const isMeetingOrganizer =
    meetingDetails?.isCreator === true || selectedMeeting?.creatorId === myUserId;
  const isMeetingAdmin = myRole === "admin" || isMeetingOrganizer;
  const meetingJoinCode =
    meetingDetails?.joinCode ?? (isMeetingOrganizer ? selectedMeeting?.joinCode : undefined);
  const isListedMeeting = meetings.some((m) => m.id === meetingRouteId || m.roomId === meetingRouteId);
  const canJoinMeeting = meetingDetails?.isParticipant === true || isListedMeeting;

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const peerConnectionsRef = useRef<Record<string, RTCPeerConnection>>({});
  const activeRoomIdRef = useRef("");

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (!token) return;
    void loadMeetings();
    void loadDirectoryUsers();
    void loadChats();
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const timer = window.setInterval(() => {
      void loadChats();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [token]);

  useEffect(() => {
    if (!token || !activeChatId) return;
    const timer = window.setInterval(() => {
      void loadMessages(activeChatId);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [token, activeChatId]);

  useEffect(() => {
    if (!token || !meetingRouteId) {
      setMeetingDetails(null);
      return;
    }
    void loadMeetingDetails(meetingRouteId);
  }, [token, meetingRouteId]);

  useEffect(() => {
    if (!token) return;
    const query = userSearch.trim();
    if (!query) {
      setUserSearchResults([]);
      setUserSearchLoading(false);
      return;
    }
    setUserSearchLoading(true);
    const timer = window.setTimeout(() => {
      void searchUsers(query);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [userSearch, token]);

  useEffect(() => {
    return () => {
      void endCall();
    };
  }, []);

  function parseApiError(bodyText: string) {
    try {
      const json = JSON.parse(bodyText) as { message?: string | string[] };
      if (Array.isArray(json.message)) return json.message.join(", ");
      if (json.message) return String(json.message);
    } catch {
      /* plain text */
    }
    return bodyText || "Unexpected error";
  }

  async function authedFetch<T>(path: string, init?: RequestInit): Promise<T> {
    const headers = new Headers(init?.headers);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const response = await fetch(`${API_BASE}${path}`, { ...init, headers });
    const bodyText = await response.text();
    if (!response.ok) throw new Error(parseApiError(bodyText));
    if (!bodyText) return undefined as T;
    return JSON.parse(bodyText) as T;
  }

  function shouldInitiateOffer(localSocketId: string, remoteSocketId: string) {
    return localSocketId.localeCompare(remoteSocketId) < 0;
  }

  async function runAction(action: () => Promise<void>, success?: string) {
    try {
      await action();
      if (success) setStatus(success);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Unexpected error");
    }
  }

  async function register(e: FormEvent) {
    e.preventDefault();
    await runAction(async () => {
      const response = await fetch(`${API_BASE}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password }),
      });
      if (!response.ok) throw new Error(await response.text());
      const data = (await response.json()) as AuthResponse;
      setToken(data.accessToken);
      setMyUserId(data.user.id);
      setMyEmail(data.user.email);
    }, "Signed up");
  }

  async function login() {
    await runAction(async () => {
      const response = await fetch(`${API_BASE}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!response.ok) throw new Error(await response.text());
      const data = (await response.json()) as AuthResponse;
      setToken(data.accessToken);
      setMyUserId(data.user.id);
      setMyEmail(data.user.email);
    }, "Signed in");
  }

  async function loadMeetings() {
    const data = await authedFetch<ScheduledMeeting[]>("/meetings");
    const sorted = [...data].sort((a, b) => {
      const aTime = new Date(a.startTimeLocal ?? 0).getTime();
      const bTime = new Date(b.startTimeLocal ?? 0).getTime();
      return bTime - aTime;
    });
    setMeetings(sorted);
  }

  async function loadDirectoryUsers() {
    const data = await authedFetch<DirectoryUser[]>("/users");
    setUsers(data);
  }

  async function searchUsers(query: string) {
    try {
      const data = await authedFetch<DirectoryUser[]>(`/users?q=${encodeURIComponent(query)}`);
      setUserSearchResults(data);
    } catch (error) {
      setUserSearchResults([]);
      setStatus(error instanceof Error ? error.message : "Помилка пошуку");
    } finally {
      setUserSearchLoading(false);
    }
  }

  async function loadMeetingDetails(meetingId: string) {
    try {
      const data = await authedFetch<MeetingDetails>(`/meetings/${meetingId}`);
      setMeetingDetails(data);
    } catch (error) {
      setMeetingDetails(null);
      setStatus(error instanceof Error ? error.message : "Не вдалося завантажити зустріч");
    }
  }

  async function joinMeetingByCode(code: string, options?: { navigate?: boolean }) {
    const trimmed = code.trim();
    if (!trimmed) throw new Error("Введіть код доступу");
    const data = await authedFetch<MeetingDetails>("/meetings/join-by-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessCode: trimmed }),
    });
    setGuestAccessCode(trimmed);
    joinAccessCodeRef.current = trimmed;
    setMeetingDetails(data);
    await loadMeetings();
    if (options?.navigate !== false) {
      goTo(`/meetings/${data.roomId}`);
    }
  }

  async function claimMeetingAccessCode() {
    await runAction(async () => {
      await joinMeetingByCode(guestAccessCode, { navigate: false });
    }, "Доступ до зустрічі надано");
  }

  async function joinFromHomeByCode() {
    await runAction(async () => {
      await joinMeetingByCode(homeJoinCode);
      setHomeJoinCode("");
    }, "Відкрито зустріч за кодом");
  }

  async function enterMeetingByCodeAndCall() {
    await runAction(async () => {
      await joinMeetingByCode(guestAccessCode, { navigate: false });
      await startCall(meetingRouteId);
    }, "У зустрічі");
  }

  async function copyJoinCode() {
    const code = meetingJoinCode;
    if (!code) return;
    await navigator.clipboard.writeText(code);
    setStatus("Код скопійовано");
  }

  async function loadChats() {
    const data = await authedFetch<Chat[]>("/chat");
    setChats(data);
  }

  async function loadMessages(chatId: string) {
    const data = await authedFetch<Message[]>(`/chat/${chatId}/messages`);
    setMessages(data);
  }

  async function openChat(chatId: string) {
    setActiveChatId(chatId);
    await loadMessages(chatId);
  }

  async function openOrCreatePrivateChat(targetUserId: string) {
    await runAction(async () => {
      const chat = await authedFetch<Chat>("/chat/private", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId }),
      });
      await loadChats();
      await openChat(chat.id);
      setPrivateTargetUserId("");
      setUserSearch("");
    });
  }

  async function createPrivateChat() {
    if (!privateTargetUserId) {
      setStatus("Оберіть користувача для приватного чату");
      return;
    }
    await openOrCreatePrivateChat(privateTargetUserId);
  }

  async function createGroupChat() {
    await runAction(async () => {
      if (!groupParticipantIds.length) throw new Error("Select at least one participant");
      await authedFetch("/chat/group", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: groupTitle, participantIds: groupParticipantIds }),
      });
      await loadChats();
      setGroupParticipantIds([]);
    }, "Group chat created");
  }

  async function sendMessage() {
    await runAction(async () => {
      if (!activeChatId || !messageText.trim()) return;
      await authedFetch("/chat/message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: activeChatId, content: messageText.trim() }),
      });
      setMessageText("");
      await loadMessages(activeChatId);
      await loadChats();
    });
  }

  async function uploadAndSendFile(file: File) {
    await runAction(async () => {
      if (!activeChatId) throw new Error("Open chat first");
      const formData = new FormData();
      formData.append("file", file);
      const upload = await authedFetch<{ url: string }>("/files/upload", { method: "POST", body: formData });
      await authedFetch("/chat/message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: activeChatId, content: `File: ${file.name}`, fileUrl: upload.url }),
      });
      await loadMessages(activeChatId);
      await loadChats();
    }, "File sent");
  }

  async function scheduleMeeting() {
    await runAction(async () => {
      const invitedUserIds = [
        ...new Set([...meetingInvitedUserIds, ...parseInvitedUserIds(meetingInvitedIds)]),
      ].filter((id) => id !== myUserId);
      if (invitedUserIds.length > 29) {
        throw new Error("Не більше 29 запрошених (разом з організатором до 30)");
      }
      await authedFetch("/meetings/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: meetingTitle,
          startTimeLocal: meetingStart,
          timezone: meetingTimezone,
          durationMinutes: meetingDuration,
          isRecorded: meetingRecorded,
          allowOpenJoin: meetingAllowOpenJoin,
          invitedUserIds,
        }),
      });
      setMeetingInvitedUserIds([]);
      setMeetingInvitedIds("");
      await loadMeetings();
    }, "Meeting scheduled");
  }

  async function deleteMeeting(meetingId: string, e?: React.MouseEvent) {
    e?.preventDefault();
    e?.stopPropagation();
    const meeting = meetings.find((m) => m.id === meetingId);
    if (myUserId && meeting?.creatorId !== myUserId) {
      setStatus("Видалити може лише організатор зустрічі");
      return;
    }
    await runAction(async () => {
      await authedFetch(`/meetings/${meetingId}`, { method: "DELETE" });
      setMeetings((prev) => prev.filter((m) => m.id !== meetingId));
      if (selectedMeetingIdForRecords === meetingId) {
        setSelectedMeetingIdForRecords("");
        setRecordings([]);
      }
      if (meetingRouteId === meetingId || meetingRouteId === meeting?.roomId) {
        goTo("/");
      }
    }, "Зустріч видалена");
  }

  function setLocalTrackEnabled(kind: "audio" | "video", enabled: boolean) {
    localStreamRef.current?.getTracks().forEach((track) => {
      if (track.kind === kind) track.enabled = enabled;
    });
  }

  function toggleMicrophone() {
    const next = !isMicOn;
    setIsMicOn(next);
    setLocalTrackEnabled("audio", next);
  }

  function toggleCamera() {
    const next = !isCameraOn;
    setIsCameraOn(next);
    setLocalTrackEnabled("video", next);
  }

  async function loadRecordingsForMeeting(meetingId: string) {
    const data = await authedFetch<RecordingRow[]>(`/meetings/${meetingId}/recordings`);
    setRecordings(data);
    setSelectedMeetingIdForRecords(meetingId);
  }

  function goTo(path: string) {
    if (window.location.pathname === path) return;
    window.history.pushState(null, "", path);
    setPathname(path);
  }

  async function loadMeetingParticipants(roomId: string) {
    try {
      const data = await authedFetch<MeetingParticipant[]>(`/meetings/${roomId}/participants`);
      setMeetingParticipants(data);
    } catch {
      setMeetingParticipants([]);
    }
  }

  function upsertRemoteStream(socketId: string, stream: MediaStream) {
    setRemoteStreams((prev) => {
      const existing = prev.find((i) => i.socketId === socketId);
      if (existing) return prev.map((i) => (i.socketId === socketId ? { ...i, stream } : i));
      return [...prev, { socketId, stream }];
    });
  }

  function removePeer(socketId: string) {
    const pc = peerConnectionsRef.current[socketId];
    if (pc) {
      pc.close();
      delete peerConnectionsRef.current[socketId];
    }
    setRemoteStreams((prev) => prev.filter((i) => i.socketId !== socketId));
  }

  async function createPeerConnection(targetSocketId: string, shouldCreateOffer: boolean) {
    if (!socketRef.current || !localStreamRef.current) return null;
    if (peerConnectionsRef.current[targetSocketId]) return peerConnectionsRef.current[targetSocketId];

    const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
    peerConnectionsRef.current[targetSocketId] = pc;
    localStreamRef.current.getTracks().forEach((track) => pc.addTrack(track, localStreamRef.current!));

    pc.onicecandidate = (event) => {
      if (!event.candidate || !socketRef.current) return;
      socketRef.current.emit("webrtc-ice-candidate", {
        roomId: activeRoomIdRef.current,
        targetSocketId,
        senderUserId: myUserId,
        payload: event.candidate,
      });
    };

    pc.ontrack = (event) => {
      const [stream] = event.streams;
      if (stream) upsertRemoteStream(targetSocketId, stream);
    };

    if (shouldCreateOffer) {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      socketRef.current.emit("webrtc-offer", {
        roomId: activeRoomIdRef.current,
        targetSocketId,
        senderUserId: myUserId,
        payload: offer,
      });
    }

    return pc;
  }

  async function startCall(roomId: string) {
    await runAction(async () => {
      if (!token || !myUserId) throw new Error("Увійдіть в акаунт");
      if (inCall) return;
      activeRoomIdRef.current = roomId;
      joinAccessCodeRef.current = guestAccessCode.trim() || meetingDetails?.joinCode || "";
      await loadMeetingParticipants(roomId);

      const localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      localStreamRef.current = localStream;
      if (localVideoRef.current) localVideoRef.current.srcObject = localStream;

      const socket = io(`${API_BASE}/meetings`, { transports: ["websocket"] });
      socketRef.current = socket;

      const emitJoinRoom = () => {
        const accessCode = joinAccessCodeRef.current.trim() || undefined;
        socket.emit("join-room", { roomId, userId: myUserId, accessCode });
      };

      socket.on("connect", emitJoinRoom);
      if (socket.connected) emitJoinRoom();

      socket.on("room-error", (payload: { message: string }) => {
        setStatus(payload.message);
        void endCall();
      });

      socket.on("room-joined", async (payload: { participants: Array<{ socketId: string }>; role?: "admin" | "guest" }) => {
        if (payload.role) setMyRole(payload.role);
        const localSocketId = socket.id;
        if (!localSocketId) return;
        for (const participant of payload.participants) {
          const offer = shouldInitiateOffer(localSocketId, participant.socketId);
          await createPeerConnection(participant.socketId, offer);
        }
        void loadMeetingParticipants(roomId);
        void loadMeetingDetails(roomId);
      });

      socket.on("participant-joined", async (payload: { socketId: string }) => {
        const localSocketId = socket.id;
        if (!localSocketId) return;
        const offer = shouldInitiateOffer(localSocketId, payload.socketId);
        await createPeerConnection(payload.socketId, offer);
        void loadMeetingParticipants(roomId);
      });

      socket.on("participant-left", (payload: { socketId: string }) => {
        removePeer(payload.socketId);
        void loadMeetingParticipants(roomId);
      });

      socket.on("webrtc-offer", async (payload: { senderSocketId: string; payload: RTCSessionDescriptionInit }) => {
        let pc = peerConnectionsRef.current[payload.senderSocketId];
        if (pc?.signalingState === "have-local-offer") {
          await pc.setLocalDescription({ type: "rollback" });
        }
        const nextPc = await createPeerConnection(payload.senderSocketId, false);
        if (!nextPc) return;
        pc = nextPc;
        await pc.setRemoteDescription(new RTCSessionDescription(payload.payload));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit("webrtc-answer", {
          roomId,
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

      setInCall(true);
      setIsMicOn(true);
      setIsCameraOn(true);
    }, "In meeting");
  }

  async function endCall() {
    Object.values(peerConnectionsRef.current).forEach((pc) => pc.close());
    peerConnectionsRef.current = {};
    setRemoteStreams([]);
    socketRef.current?.disconnect();
    socketRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    setIsScreenSharing(false);
    setInCall(false);
    setIsMicOn(true);
    setIsCameraOn(true);
    setMyRole("");
    activeRoomIdRef.current = "";
  }

  async function shareScreen() {
    await runAction(async () => {
      if (!inCall || !localStreamRef.current || !socketRef.current) return;
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const displayTrack = display.getVideoTracks()[0];
      screenStreamRef.current = display;
      setIsScreenSharing(true);

      Object.values(peerConnectionsRef.current).forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === "video");
        if (sender) void sender.replaceTrack(displayTrack);
      });
      if (localVideoRef.current) localVideoRef.current.srcObject = display;

      displayTrack.onended = () => {
        const cameraTrack = localStreamRef.current?.getVideoTracks()[0];
        if (!cameraTrack) return;
        Object.values(peerConnectionsRef.current).forEach((pc) => {
          const sender = pc.getSenders().find((s) => s.track?.kind === "video");
          if (sender) void sender.replaceTrack(cameraTrack);
        });
        if (localVideoRef.current && localStreamRef.current) localVideoRef.current.srcObject = localStreamRef.current;
        setIsScreenSharing(false);
      };
    });
  }

  async function startRecordingInMeeting() {
    await runAction(async () => {
      const roomId = activeRoomIdRef.current || meetingRouteId;
      if (!roomId) throw new Error("No active room");
      await authedFetch(`/meetings/${roomId}/recording/start`, { method: "POST" });
    }, "Recording started");
  }

  async function stopRecordingInMeeting() {
    await runAction(async () => {
      const roomId = activeRoomIdRef.current || meetingRouteId;
      if (!roomId) throw new Error("No active room");
      await authedFetch(`/meetings/${roomId}/recording/stop`, { method: "POST" });
    }, "Recording stopped");
  }

  if (meetingRouteId) {
    const meetingTitle = meetingDetails?.title ?? selectedMeeting?.title ?? "Meeting";
    return (
      <main className="meet-page">
        <header className="meet-topbar">
          <button type="button" className="ghost" onClick={() => goTo("/")}>
            Back
          </button>
          <strong>{meetingTitle}</strong>
          <span>{myEmail || "guest"}</span>
        </header>

        {/* {isMeetingAdmin && meetingJoinCode ? (
          <div className="meet-access-code">
            <span>Код доступу для незапрошених:</span>
            <code>{meetingJoinCode}</code>
            <button type="button" className="secondary" onClick={() => void copyJoinCode()}>
              Копіювати
            </button>
          </div>
        ) : null} */}

        {!canJoinMeeting ? (
          <div className="meet-guest-join">
            <input
              value={guestAccessCode}
              onChange={(e) => {
                setGuestAccessCode(e.target.value);
                joinAccessCodeRef.current = e.target.value;
              }}
              placeholder="Код доступу до зустрічі"
            />
            <button type="button" className="secondary" onClick={() => void claimMeetingAccessCode()} disabled={!token || !guestAccessCode.trim()}>
              Підтвердити код
            </button>
            <button type="button" onClick={() => void enterMeetingByCodeAndCall()} disabled={!token || !guestAccessCode.trim()}>
              Увійти за кодом
            </button>
          </div>
        ) : null}

        <section className="meet-stage">
          <div className="meet-video-grid">
            <VideoTile title="You" videoRef={localVideoRef} muted active={inCall} cameraOff={!isCameraOn} />
            {remoteStreams.map((r) => (
              <RemoteVideo key={r.socketId} stream={r.stream} title={`Participant ${r.socketId.slice(0, 6)}`} />
            ))}
          </div>
          <aside className="meet-side">
            <h3>
              Participants ({Math.max(meetingParticipants.length, remoteStreams.length + (inCall ? 1 : 0))}/30)
            </h3>
            <div className="meet-participants-list">
              {meetingParticipants.map((p) => (
                <div key={p.userId} className="participant-row meet-participant-row">
                  <span>{p.name || p.email || p.userId.slice(0, 8)}</span>
                  <code>{p.role}</code>
                </div>
              ))}
            </div>
          </aside>
        </section>

        <footer className="meet-controls">
          <button type="button" onClick={() => void startCall(meetingRouteId)} disabled={inCall || !token}>
            Join
          </button>
          <button type="button" className="secondary" onClick={() => void endCall()} disabled={!inCall}>
            Leave
          </button>
          <button type="button" className="secondary" onClick={() => void toggleMicrophone()} disabled={!inCall}>
            {isMicOn ? "Mute mic" : "Unmute mic"}
          </button>
          <button type="button" className="secondary" onClick={() => void toggleCamera()} disabled={!inCall}>
            {isCameraOn ? "Camera off" : "Camera on"}
          </button>
          <button type="button" className="secondary" onClick={() => void shareScreen()} disabled={!inCall}>
            {isScreenSharing ? "Sharing..." : "Share screen"}
          </button>
          {isMeetingAdmin ? (
            <>
              <button type="button" onClick={() => void startRecordingInMeeting()} disabled={!inCall}>
                Start recording
              </button>
              <button type="button" className="secondary" onClick={() => void stopRecordingInMeeting()} disabled={!inCall}>
                Stop recording
              </button>
            </>
          ) : null}
        </footer>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="hero">
        <div>
          <p className="eyebrow">TeamsAnalog</p>
          <h1>Corporate communication workspace</h1>
          <p className="hero-copy">{status}</p>
        </div>
        <div className="session-card">
          <span>Current user</span>
          <strong>{myEmail || "Not signed in"}</strong>
          <code>{myUserId || "-"}</code>
        </div>
      </header>

      <section className="panel auth-panel">
        <div>
          <h2>Auth</h2>
          <p>Sign up or sign in to continue.</p>
        </div>
        <form className="auth-form" onSubmit={register}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" />
          <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" />
          <input value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" type="password" />
          <button type="submit">Sign up</button>
          <button type="button" className="secondary" onClick={login}>
            Sign in
          </button>
        </form>
      </section>

      <section className="panel workspace-section">
        <div className="section-heading">
          <h2>Meetings</h2>
          <button className="ghost" onClick={() => void loadMeetings()} disabled={!token}>
            Refresh
          </button>
        </div>

        <div className="join-by-code-panel">
          <h3>Приєднатися за кодом (без запрошення)</h3>
          <div className="meet-guest-join">
            <input
              value={homeJoinCode}
              onChange={(e) => setHomeJoinCode(e.target.value)}
              placeholder="Вставте код зустрічі"
              disabled={!token}
            />
            <button type="button" onClick={() => void joinFromHomeByCode()} disabled={!token || !homeJoinCode.trim()}>
              Приєднатись
            </button>
          </div>
        </div>

        <div className="form-grid">
          <input value={meetingTitle} onChange={(e) => setMeetingTitle(e.target.value)} placeholder="Title" />
          <input type="datetime-local" value={meetingStart} onChange={(e) => setMeetingStart(e.target.value)} />
          <select value={meetingTimezone} onChange={(e) => setMeetingTimezone(e.target.value)}>
            {TIMEZONES.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
          <input type="number" min={15} step={5} value={meetingDuration} onChange={(e) => setMeetingDuration(Number(e.target.value))} />
        </div>
        <div className="invite-picker">
          <select
            multiple
            value={meetingInvitedUserIds}
            onChange={(e) => setMeetingInvitedUserIds(Array.from(e.target.selectedOptions).map((o) => o.value))}
          >
            {users.map((u) => (
              <option key={u.id} value={u.id} disabled={u.id === myUserId}>
                {u.name} ({u.email})
              </option>
            ))}
          </select>
          <span className="invite-hint">До 29 запрошених (разом з вами — 30 учасників)</span>
        </div>
        <textarea
          value={meetingInvitedIds}
          onChange={(e) => setMeetingInvitedIds(e.target.value)}
          placeholder="Або UUID через кому"
        />
        <label className="checkbox-row">
          <input type="checkbox" checked={meetingRecorded} onChange={(e) => setMeetingRecorded(e.target.checked)} />
          Record by default
        </label>
        <label className="checkbox-row">
          <input type="checkbox" checked={meetingAllowOpenJoin} onChange={(e) => setMeetingAllowOpenJoin(e.target.checked)} />
          Дозволити приєднання незапрошених за кодом
        </label>
        <button onClick={() => void scheduleMeeting()} disabled={!token}>
          Schedule
        </button>

        <div className="meetings-list-scroll list-stack">
          {meetings.map((meeting) => (
            <article className="meeting-row" key={meeting.id}>
              <div>
                <strong>{meeting.title}</strong>
                <span>{meeting.startTimeLocal ?? "-"}</span>
                {meeting.joinCode ? (
                  <span className="meeting-code-hint">
                    Код: <code>{meeting.joinCode}</code>
                  </span>
                ) : null}
              </div>
              <div className="row-actions">
                <button className="secondary" onClick={() => goTo(`/meetings/${meeting.roomId}`)}>
                  Open meeting
                </button>
                <button className="ghost" onClick={() => void loadRecordingsForMeeting(meeting.id)}>
                  Recordings
                </button>
                {meeting.creatorId === myUserId ? (
                  <button type="button" className="ghost" onClick={(e) => void deleteMeeting(meeting.id, e)}>
                    Delete
                  </button>
                ) : null}
              </div>
            </article>
          ))}
          {meetings.length === 0 ? <p className="empty-state">Немає запланованих зустрічей.</p> : null}
        </div>
      </section>

      <section className="panel workspace-section">
        <div className="section-heading">
          <h2>Chats</h2>
          <button className="ghost" onClick={() => void loadChats()} disabled={!token}>
            Refresh
          </button>
        </div>

        <div className="chat-create">
          <input
            value={userSearch}
            onChange={(e) => setUserSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void searchUsers(userSearch.trim());
            }}
            placeholder="Пошук за email, ім'ям або id"
          />
          <button type="button" className="secondary" onClick={() => void searchUsers(userSearch.trim())} disabled={!token || !userSearch.trim()}>
            Search
          </button>
        </div>

        {userSearch.trim() ? (
          <div className="user-search-results">
            {userSearchLoading ? (
              <p className="empty-state">Пошук...</p>
            ) : userSearchResults.length === 0 ? (
              <p className="empty-state">Користувачів не знайдено.</p>
            ) : (
              userSearchResults.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  className="user-search-item"
                  onClick={() => void openOrCreatePrivateChat(u.id)}
                  disabled={!token || u.id === myUserId}
                >
                  <strong>{u.name}</strong>
                  <span>{u.email}</span>
                </button>
              ))
            )}
          </div>
        ) : null}

        <div className="chat-create">
          <select value={privateTargetUserId} onChange={(e) => setPrivateTargetUserId(e.target.value)}>
            <option value="">Оберіть користувача для приватного чату</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.email})
              </option>
            ))}
          </select>
          <button className="secondary" onClick={() => void createPrivateChat()} disabled={!token || !privateTargetUserId}>
            Private chat
          </button>
        </div>

        <div className="chat-create">
          <input value={groupTitle} onChange={(e) => setGroupTitle(e.target.value)} placeholder="Group title" />
          <select
            multiple
            value={groupParticipantIds}
            onChange={(e) => setGroupParticipantIds(Array.from(e.target.selectedOptions).map((o) => o.value))}
          >
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.email})
              </option>
            ))}
          </select>
          <button className="secondary" onClick={() => void createGroupChat()} disabled={!token || groupParticipantIds.length === 0}>
            Group chat
          </button>
        </div>

        <div className="chat-layout">
          <div className="chat-list">
            {chats.map((chat) => (
              <button key={chat.id} className={chat.id === activeChatId ? "chat-item active" : "chat-item"} onClick={() => void openChat(chat.id)}>
                <strong>{chat.title || (chat.type === "private" ? "Private" : "Group")}</strong>
                <span>{chat.id.slice(0, 8)}</span>
              </button>
            ))}
          </div>

          <div className="messages-panel">
            <div className="messages-list">
              {messages.map((m) => (
                <article key={m.id} className="message">
                  <span>{m.sender?.name || m.sender?.email || "User"}</span>
                  <p>{m.content}</p>
                  {m.fileUrl ? (
                    <a href={m.fileUrl} target="_blank" rel="noreferrer">
                      File
                    </a>
                  ) : null}
                </article>
              ))}
            </div>
            <div className="composer">
              <input
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void sendMessage();
                }}
                placeholder="Message"
              />
              <button onClick={() => void sendMessage()} disabled={!activeChatId}>
                Send
              </button>
              <label className="file-button">
                File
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

      <section className="panel workspace-section">
        <div className="section-heading">
          <h2>Saved recordings</h2>
          <span>{selectedMeetingIdForRecords ? selectedMeetingIdForRecords.slice(0, 8) : "no meeting selected"}</span>
        </div>
        <div className="list-stack">
          {recordings.map((r) => (
            <article key={r.id} className="recording-row">
              <div>
                <strong>{r.status}</strong>
                <span>{new Date(r.startedAt).toLocaleString("uk-UA")}</span>
                {r.errorMessage ? <small>{r.errorMessage}</small> : null}
              </div>
              {r.fileUrl ? (
                <a href={r.fileUrl} target="_blank" rel="noreferrer">
                  File
                </a>
              ) : null}
            </article>
          ))}
          {recordings.length === 0 ? <p className="empty-state">No recordings yet.</p> : null}
        </div>
      </section>
    </main>
  );
}

function VideoTile({
  title,
  videoRef,
  muted,
  active,
  cameraOff,
}: {
  title: string;
  videoRef: React.RefObject<HTMLVideoElement>;
  muted?: boolean;
  active?: boolean;
  cameraOff?: boolean;
}) {
  return (
    <div className="video-tile">
      <video ref={videoRef} autoPlay playsInline muted={muted} />
      <span>{title}</span>
      {!active ? <div className="video-placeholder">Not connected</div> : null}
      {active && cameraOff ? <div className="video-placeholder">Camera off</div> : null}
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
