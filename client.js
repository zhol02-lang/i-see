// WebRTC mesh + chat + screen-share + video sync (client)
const socket = io();

// UI elements
const joinBtn = document.getElementById('join-btn');
const roomInput = document.getElementById('room-id');
const localVideo = document.getElementById('localVideo');
const peersDiv = document.getElementById('peers');
const messagesDiv = document.getElementById('messages');
const chatInput = document.getElementById('chat-input');
const sendChatBtn = document.getElementById('send-chat');
const nameInput = document.getElementById('name');

const toggleCameraBtn = document.getElementById('toggle-camera');
const toggleMicBtn = document.getElementById('toggle-mic');
const shareScreenBtn = document.getElementById('share-screen');

const sharedVideo = document.getElementById('sharedVideo');
const videoUrlInput = document.getElementById('video-url');
const loadUrlBtn = document.getElementById('load-url');
const playUrlBtn = document.getElementById('play-url');
const pauseUrlBtn = document.getElementById('pause-url');
const seekUrlBtn = document.getElementById('seek-url');
const shareUrlBtn = document.getElementById('share-url-btn');

let localStream = null;
let pcs = {}; // peerId -> RTCPeerConnection
let dataChannels = {};
let isHostingSync = false;
let roomId = null;

const configuration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' }
  ]
};

async function startLocalMedia() {
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    localVideo.srcObject = localStream;
  } catch (e) {
    console.error('getUserMedia error', e);
    alert('Please allow camera and mic.');
  }
}

async function makePeerConnection(peerId, createOffer = false) {
  if (pcs[peerId]) return pcs[peerId];

  const pc = new RTCPeerConnection(configuration);
  pcs[peerId] = pc;

  if (localStream) {
    for (const track of localStream.getTracks()) {
      pc.addTrack(track, localStream);
    }
  }

  const el = document.createElement('video');
  el.id = 'video-' + peerId;
  el.autoplay = true;
  el.playsInline = true;
  el.width = 240;

  const wrapper = document.createElement('div');
  wrapper.className = 'peer';
  wrapper.appendChild(el);
  const label = document.createElement('div');
  label.textContent = 'Peer: ' + peerId;
  wrapper.appendChild(label);
  peersDiv.appendChild(wrapper);

  pc.ontrack = event => {
    el.srcObject = event.streams[0];
  };

  pc.onicecandidate = event => {
    if (event.candidate) {
      socket.emit('ice-candidate', { target: peerId, candidate: event.candidate });
    }
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
      cleanupPeer(peerId);
    }
  };

  if (createOffer) {
    const dc = pc.createDataChannel('chat');
    dc.onmessage = e => console.log('dc message', e.data);
    dataChannels[peerId] = dc;
  } else {
    pc.ondatachannel = e => {
      const dc = e.channel;
      dataChannels[peerId] = dc;
      dc.onmessage = ev => console.log('dc msg', ev.data);
    };
  }

  if (createOffer) {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit('offer', { target: peerId, sdp: pc.localDescription });
  }

  return pc;
}

function cleanupPeer(peerId) {
  if (pcs[peerId]) {
    pcs[peerId].close();
    delete pcs[peerId];
  }
  const vid = document.getElementById('video-' + peerId);
  if (vid && vid.parentElement) vid.parentElement.remove();
}

// Signaling handlers
socket.on('existing-users', clients => {
  clients.forEach(async id => {
    await makePeerConnection(id, true);
  });
});

socket.on('user-joined', async id => {
  await makePeerConnection(id, true);
});

socket.on('offer', async ({ from, sdp }) => {
  const pc = await makePeerConnection(from, false);
  await pc.setRemoteDescription(new RTCSessionDescription(sdp));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket.emit('answer', { target: from, sdp: pc.localDescription });
});

socket.on('answer', async ({ from, sdp }) => {
  const pc = pcs[from];
  if (!pc) return;
  await pc.setRemoteDescription(new RTCSessionDescription(sdp));
});

socket.on('ice-candidate', async ({ from, candidate }) => {
  const pc = pcs[from];
  if (!pc) return;
  try {
    await pc.addIceCandidate(candidate);
  } catch (e) {
    console.warn('Error adding ice candidate', e);
  }
});

socket.on('user-left', id => {
  cleanupPeer(id);
});

// Chat
sendChatBtn.onclick = () => {
  const text = chatInput.value.trim();
  if (!text || !roomId) return;
  socket.emit('chat-message', { room: roomId, message: text, name: nameInput.value || 'Guest' });
  chatInput.value = '';
};

socket.on('chat-message', ({ id, message, name, ts }) => {
  const el = document.createElement('div');
  el.className = 'message';
  el.textContent = `[${new Date(ts).toLocaleTimeString()}] ${name}: ${message}`;
  messagesDiv.appendChild(el);
  messagesDiv.scrollTop = messagesDiv.scrollHeight;
});

// Join room action
joinBtn.onclick = async () => {
  if (!roomInput.value) {
    alert('Enter a room id.');
    return;
  }
  roomId = roomInput.value;
  await startLocalMedia();
  socket.emit('join-room', roomId);
};

// Toggle camera/mic
toggleCameraBtn.onclick = () => {
  if (!localStream) return;
  const videoTrack = localStream.getVideoTracks()[0];
  if (videoTrack) {
    videoTrack.enabled = !videoTrack.enabled;
    toggleCameraBtn.textContent = videoTrack.enabled ? 'Turn Camera Off' : 'Turn Camera On';
  }
};

toggleMicBtn.onclick = () => {
  if (!localStream) return;
  const audioTrack = localStream.getAudioTracks()[0];
  if (audioTrack) {
    audioTrack.enabled = !audioTrack.enabled;
    toggleMicBtn.textContent = audioTrack.enabled ? 'Mute' : 'Unmute';
  }
};

// Screen share
shareScreenBtn.onclick = async () => {
  if (!roomId) {
    alert('Join a room first.');
    return;
  }
  try {
    const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    const displayTrack = displayStream.getVideoTracks()[0];

    for (const peerId of Object.keys(pcs)) {
      const pc = pcs[peerId];
      const senders = pc.getSenders().filter(s => s.track && s.track.kind === 'video');
      if (senders.length) {
        await senders[0].replaceTrack(displayTrack);
      }
    }

    localVideo.srcObject = displayStream;

    displayTrack.onended = async () => {
      if (!localStream) return;
      for (const peerId of Object.keys(pcs)) {
        const pc = pcs[peerId];
        const senders = pc.getSenders().filter(s => s.track && s.track.kind === 'video');
        if (senders.length) {
          await senders[0].replaceTrack(localStream.getVideoTracks()[0]);
        }
      }
      localVideo.srcObject = localStream;
    };
  } catch (e) {
    console.error('screen share failed', e);
  }
};

// Video URL sync
loadUrlBtn.onclick = () => {
  const url = videoUrlInput.value.trim();
  if (!url) return alert('Enter video URL (https .mp4 etc.)');
  sharedVideo.src = url;
};

playUrlBtn.onclick = () => {
  if (!sharedVideo.src) return alert('Load a URL first');
  sharedVideo.play();
  if (isHostingSync && roomId) {
    socket.emit('video-sync', { room: roomId, cmd: { type: 'play', time: sharedVideo.currentTime } });
  }
};

pauseUrlBtn.onclick = () => {
  sharedVideo.pause();
  if (isHostingSync && roomId) {
    socket.emit('video-sync', { room: roomId, cmd: { type: 'pause', time: sharedVideo.currentTime } });
  }
};

seekUrlBtn.onclick = () => {
  sharedVideo.currentTime = 30;
  if (isHostingSync && roomId) {
    socket.emit('video-sync', { room: roomId, cmd: { type: 'seek', time: 30 } });
  }
};

socket.on('video-sync', cmd => {
  if (!sharedVideo.src) return;
  if (cmd.type === 'play') {
    const now = cmd.time || 0;
    const delta = Math.abs(sharedVideo.currentTime - now);
    if (delta > 0.5) sharedVideo.currentTime = now;
    sharedVideo.play();
  } else if (cmd.type === 'pause') {
    sharedVideo.pause();
    if (typeof cmd.time === 'number') sharedVideo.currentTime = cmd.time;
  } else if (cmd.type === 'seek') {
    sharedVideo.currentTime = cmd.time;
  }
});

// Host sync toggle
shareUrlBtn.onclick = () => {
  isHostingSync = !isHostingSync;
  shareUrlBtn.textContent = isHostingSync ? 'Hosting Sync (ON)' : 'Host Sync';
};