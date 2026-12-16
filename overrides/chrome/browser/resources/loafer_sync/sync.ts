// Loafer's sync page (LOAF-428): loaded hidden by the browser's
// SyncService while sync is on. It keeps one WebSocket to the meeting point
// (server/sync/PROTOCOL.md) and one WebRTC data channel per paired device
// that is online. Everything that needs the device's key, or decides
// anything, the browser does: this page signs nothing itself, and hands
// what arrives to the browser as it came.
//
// A data channel carries nothing until both sides have proved, with their
// paired keys, the certificates of this very connection (signDtls /
// verifyDtls): the meeting point introduces devices, but can't stand in
// between them.
//
// On the home network (LOAF-431) the browser stands in for the meeting
// point: its messages arrive by lanMessage in the meeting point's words, and
// this page's go back by lanSend. A device is linked once, by whichever way
// found it first.

import {PageCallbackRouter, PageHandlerFactory, PageHandlerRemote} from './loafer_sync.mojom-webui.js';
import type {Config} from './loafer_sync.mojom-webui.js';

const router = new PageCallbackRouter();
const handler = new PageHandlerRemote();
PageHandlerFactory.getRemote().createPageHandler(
    router.$.bindNewPipeAndPassRemote(), handler.$.bindNewPipeAndPassReceiver());

// How a message travels: the meeting point's WebSocket, or the home network.
type Via = 'ws'|'lan';

interface Link {
  peer: string;
  via: Via;
  offerer: boolean;
  pc: RTCPeerConnection;
  dc: RTCDataChannel|null;
  pending: RTCIceCandidateInit[];
  sentAuth: boolean;
  theirAuth: boolean;
  ready: boolean;
  chunks: Map<string, string[]>;
}

// One message on a data channel is kept well under the SCTP limit; larger
// ones go in pieces.
const CHUNK = 60000;
// How long a link may take to come up before it's tried again.
const LINK_TIMEOUT = 20000;

let config: Config|null = null;
let ws: WebSocket|null = null;
let iceServers: RTCIceServer[] = [];
let backoff = 1000;
let reconnect = 0;
let lastError = '';
let pairRoom = '';
let pairPeer = '';
let pairVia: Via = 'ws';
const links = new Map<string, Link>();
// Setup choices waiting for their device's link (LOAF-433).
const pendingSetup = new Map<string, string>();
// The paired devices each way says are online.
const present: Record<Via, Set<string>> = {ws: new Set(), lan: new Set()};

function send(m: object) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(m));
  }
}

function sendVia(via: Via, m: object) {
  if (via === 'ws') {
    send(m);
  } else if (config && config.lan) {
    handler.lanSend(JSON.stringify(m));
  }
}

function wsOpen(): boolean {
  return !!ws && ws.readyState === WebSocket.OPEN;
}

// A device came or went one way. It is online while either way has it; it
// is linked by the first way that found it, and by the other if that goes.
function presence(peer: string, via: Via, online: boolean) {
  if (!config || !config.peers.includes(peer)) {
    return;
  }
  if (online) {
    present[via].add(peer);
  } else {
    present[via].delete(peer);
  }
  handler.peerOnline(peer, present.ws.has(peer) || present.lan.has(peer));
  const link = links.get(peer);
  if (!online && link && link.via === via) {
    closeLink(peer);
  }
  // One side offers: the one whose key sorts first.
  if (!links.has(peer) && config.key < peer) {
    const way: Via|null = present[via].has(peer) ? via :
        present.ws.has(peer) ? 'ws' : present.lan.has(peer) ? 'lan' : null;
    if (way) {
      openLink(peer, true, way);
    }
  }
}

function dropWay(via: Via) {
  for (const [peer, link] of [...links.entries()]) {
    if (link.via === via) {
      closeLink(peer);
    }
  }
  for (const peer of [...present[via]]) {
    presence(peer, via, false);
  }
}

function fingerprint(sdp: string|undefined): string {
  const m = /a=fingerprint:(\S+) (\S+)/.exec(sdp || '');
  return m ? `${m[1]!.toLowerCase()} ${m[2]!.toUpperCase()}` : '';
}

// --- the meeting point -----------------------------------------------------------

function connect() {
  clearTimeout(reconnect);
  if (ws) {
    ws.onclose = null;
    ws.close();
    ws = null;
  }
  dropWay('ws');
  if (!config || !config.url) {
    handler.setStatus(false, '');
    return;
  }
  const socket = new WebSocket(config.url);
  ws = socket;
  socket.onmessage = e => {
    // Untrusted JSON, checked field by field where it is used.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let m: any;
    try {
      m = JSON.parse(e.data);
    } catch {
      return;
    }
    if (m && typeof m.t === 'string') {
      onServer(m, 'ws');
    }
  };
  socket.onclose = () => {
    if (ws !== socket) {
      return;
    }
    ws = null;
    handler.setStatus(false, lastError || 'Can\'t reach the meeting point.');
    dropWay('ws');
    reconnect = setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 60000);
  };
}

// Untrusted JSON, checked field by field where it is used.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function onServer(m: any, via: Via) {
  if (!config) {
    return;
  }
  // The home network answers for presence, signals and pairing alone.
  if (via === 'lan' && ['challenge', 'welcome', 'turn'].includes(m.t)) {
    return;
  }
  // Pairing's answers count only from the way it was started.
  if (m.t.startsWith('pair-') && via !== pairVia) {
    return;
  }
  switch (m.t) {
    case 'challenge': {
      const {sig} = await handler.signAuth(config.host, String(m.nonce));
      send({t: 'hello', key: config.key, password: config.password, sig});
      break;
    }
    case 'welcome':
      backoff = 1000;
      lastError = '';
      iceServers = m.turn ?
          [{urls: m.turn.urls, username: m.turn.username, credential: m.turn.credential}] :
          [];
      handler.setStatus(true, '');
      send({t: 'peers', keys: config.peers});
      break;
    case 'turn':
      if (m.turn) {
        iceServers = [{urls: m.turn.urls, username: m.turn.username, credential: m.turn.credential}];
      }
      break;
    case 'presence':
      presence(String(m.key), via, !!m.online);
      break;
    case 'signal':
      onSignal(String(m.from), m.data, via);
      break;
    case 'pair-peer': {
      pairPeer = String(m.key);
      const {sig} = await handler.signPair(pairPeer, pairRoom);
      sendVia(via, {t: 'pair-msg', data: {t: 'hello', name: config.name, sig}});
      break;
    }
    case 'pair-msg': {
      const d = m.data || {};
      if (d.t === 'hello' && pairPeer) {
        const {ok} = await handler.pairPeer(
            pairPeer, String(d.name || ''), pairRoom, String(d.sig || ''));
        if (!ok) {
          sendVia(via, {t: 'pair-close'});
        }
      } else if (d.t === 'confirm') {
        handler.pairConfirmedByPeer(!!d.match);
      }
      break;
    }
    case 'pair-closed':
      if (pairRoom) {
        pairRoom = '';
        pairPeer = '';
        handler.pairClosed('closed');
      }
      break;
    case 'error':
      if (via === 'lan' && m.code !== 'no-room') {
        break;
      }
      switch (m.code) {
        case 'password':
          lastError = 'The meeting point didn\'t accept the password.';
          break;
        case 'signature':
          lastError = 'The meeting point didn\'t accept this device. Check its address.';
          break;
        case 'no-room':
        case 'room-full':
        case 'room-taken':
        case 'busy':
        case 'bad-room':
        case 'no-peer':
          if (pairRoom) {
            pairRoom = '';
            pairPeer = '';
            handler.pairClosed(String(m.code));
          }
          break;
      }
      break;
  }
}

// --- the devices --------------------------------------------------------------------

function closeLink(peer: string) {
  const link = links.get(peer);
  if (!link) {
    return;
  }
  links.delete(peer);
  link.dc?.close();
  link.pc.close();
}

function newLink(peer: string, offerer: boolean, via: Via): Link {
  closeLink(peer);
  // On the home network the devices reach each other directly: no relay.
  const pc = new RTCPeerConnection(via === 'lan' ? {iceServers: []} : {
    iceServers,
    iceTransportPolicy: config && config.relayOnly ? 'relay' : 'all',
  });
  const link: Link = {
    peer, via, offerer, pc, dc: null, pending: [], sentAuth: false,
    theirAuth: false, ready: false, chunks: new Map(),
  };
  links.set(peer, link);
  // A link that isn't up after a while -- an offer or answer lost, ICE
  // stuck -- is dropped, and the offering side starts again while the other
  // is still there.
  setTimeout(() => {
    if (links.get(peer) === link && !link.ready) {
      closeLink(peer);
      if (offerer && present[via].has(peer)) {
        openLink(peer, true, via);
      }
    }
  }, LINK_TIMEOUT);
  pc.onicecandidate = e => {
    if (e.candidate) {
      sendVia(via, {t: 'signal', to: peer, data: {t: 'cand', c: e.candidate.toJSON()}});
    }
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' && links.get(peer) === link) {
      closeLink(peer);
      // The offering side tries again while the other is still there.
      if (offerer) {
        setTimeout(() => {
          if (!links.has(peer) && present[via].has(peer)) {
            openLink(peer, true, via);
          }
        }, 5000);
      }
    }
  };
  pc.ondatachannel = e => useChannel(link, e.channel);
  return link;
}

async function openLink(peer: string, offerer: boolean, via: Via) {
  const link = newLink(peer, offerer, via);
  if (!offerer) {
    return;
  }
  useChannel(link, link.pc.createDataChannel('loafer-sync', {ordered: true}));
  const offer = await link.pc.createOffer();
  await link.pc.setLocalDescription(offer);
  sendVia(via, {t: 'signal', to: peer, data: {t: 'offer', sdp: offer.sdp}});
}

// Untrusted JSON, checked field by field where it is used.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function onSignal(peer: string, d: any, via: Via) {
  if (!d || !config || !config.peers.includes(peer)) {
    return;
  }
  if (d.t === 'offer') {
    // Already linked the other way and working: that link stays.
    const had = links.get(peer);
    if (had && had.via !== via && had.ready) {
      return;
    }
    const link = newLink(peer, false, via);
    await link.pc.setRemoteDescription({type: 'offer', sdp: String(d.sdp)});
    await flush(link);
    const answer = await link.pc.createAnswer();
    await link.pc.setLocalDescription(answer);
    sendVia(via, {t: 'signal', to: peer, data: {t: 'answer', sdp: answer.sdp}});
  } else if (d.t === 'answer') {
    const link = links.get(peer);
    if (link && link.via === via && link.offerer && !link.pc.remoteDescription) {
      await link.pc.setRemoteDescription({type: 'answer', sdp: String(d.sdp)});
      await flush(link);
    }
  } else if (d.t === 'cand') {
    const link = links.get(peer);
    if (!link || link.via !== via) {
      return;
    }
    if (link.pc.remoteDescription) {
      await link.pc.addIceCandidate(d.c).catch(() => {});
    } else {
      link.pending.push(d.c);
    }
  }
}

async function flush(link: Link) {
  for (const c of link.pending.splice(0)) {
    await link.pc.addIceCandidate(c).catch(() => {});
  }
}

function useChannel(link: Link, dc: RTCDataChannel) {
  link.dc = dc;
  dc.onopen = () => authenticate(link);
  dc.onclose = () => {
    if (links.get(link.peer) === link) {
      closeLink(link.peer);
    }
  };
  dc.onmessage = e => onData(link, String(e.data));
}

function channelSend(link: Link, m: object) {
  const dc = link.dc;
  if (!dc || dc.readyState !== 'open') {
    return;
  }
  const s = JSON.stringify(m);
  if (s.length <= CHUNK) {
    dc.send(s);
    return;
  }
  const id = Math.random().toString(36).slice(2);
  const n = Math.ceil(s.length / CHUNK);
  for (let i = 0; i < n; i++) {
    dc.send(JSON.stringify({t: 'chunk', id, i, n, s: s.slice(i * CHUNK, (i + 1) * CHUNK)}));
  }
}

async function authenticate(link: Link) {
  const local = fingerprint(link.pc.localDescription?.sdp);
  const remote = fingerprint(link.pc.remoteDescription?.sdp);
  const {sig} = await handler.signDtls(link.peer, local, remote);
  if (!sig) {
    closeLink(link.peer);
    return;
  }
  channelSend(link, {t: 'auth', sig});
  link.sentAuth = true;
  maybeReady(link);
}

function maybeReady(link: Link) {
  if (link.sentAuth && link.theirAuth && !link.ready) {
    link.ready = true;
    const mode = pendingSetup.get(link.peer);
    if (mode) {
      pendingSetup.delete(link.peer);
      channelSend(link, {t: 'setup', mode});
    }
    sendState(link);
  }
}

// |reply|: the other side answers with its own (Sync now): a state sent as
// an answer asks for none, so two devices never keep answering each other.
async function sendState(link: Link, reply = false) {
  if (!link.ready) {
    return;
  }
  const {json} = await handler.buildState(link.peer);
  if (json) {
    channelSend(link, {t: 'state', json, reply});
  }
}

async function onData(link: Link, raw: string) {
  // Untrusted JSON, checked field by field where it is used.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let m: any;
  try {
    m = JSON.parse(raw);
  } catch {
    return;
  }
  if (m.t === 'chunk') {
    const n = Number(m.n), i = Number(m.i);
    if (!(n > 0 && n <= 200 && i >= 0 && i < n)) {
      return;
    }
    const parts = link.chunks.get(m.id) || new Array<string>(n).fill('');
    parts[i] = String(m.s);
    link.chunks.set(m.id, parts);
    if (parts.every(p => p !== '')) {
      link.chunks.delete(m.id);
      onData(link, parts.join(''));
    }
    return;
  }
  if (m.t === 'auth') {
    const local = fingerprint(link.pc.localDescription?.sdp);
    const remote = fingerprint(link.pc.remoteDescription?.sdp);
    const {ok} = await handler.verifyDtls(link.peer, local, remote, String(m.sig || ''));
    if (!ok) {
      closeLink(link.peer);
      return;
    }
    link.theirAuth = true;
    maybeReady(link);
    return;
  }
  if (!link.ready) {
    return;  // nothing else before both have proved their keys
  }
  if (m.t === 'setup') {
    handler.setupFromPeer(link.peer, String(m.mode || ''));
    return;
  }
  if (m.t === 'state') {
    await handler.applyState(link.peer, String(m.json || ''));
    if (m.reply === true) {
      sendState(link);
    }
  }
}

// --- the browser's asks ----------------------------------------------------------------

router.configChanged.addListener(async () => {
  const before = config;
  ({config} = await handler.getConfig());
  if (before && before.lan && (!config || !config.lan)) {
    dropWay('lan');
  }
  if (!before || !config || before.url !== config.url ||
      before.password !== config.password || before.key !== config.key) {
    connect();
    return;
  }
  for (const peer of [...links.keys()]) {
    if (!config.peers.includes(peer)) {
      closeLink(peer);
    }
  }
  send({t: 'peers', keys: config.peers});
});

router.syncNow.addListener(() => {
  for (const link of links.values()) {
    sendState(link, true);
  }
});

router.localChanged.addListener(() => {
  for (const link of links.values()) {
    sendState(link);
  }
});

// Pairing goes through the meeting point when there is one, and on the
// home network otherwise: both devices choose the same way.
router.openPairing.addListener((room: string) => {
  pairRoom = room;
  pairPeer = '';
  pairVia = wsOpen() ? 'ws' : 'lan';
  sendVia(pairVia, {t: 'pair-open', room});
});

router.joinPairing.addListener((room: string) => {
  pairRoom = room;
  pairPeer = '';
  pairVia = wsOpen() ? 'ws' : 'lan';
  sendVia(pairVia, {t: 'pair-join', room});
});

router.sendPairConfirm.addListener((match: boolean) => {
  sendVia(pairVia, {t: 'pair-msg', data: {t: 'confirm', match}});
});

router.closePairing.addListener(() => {
  if (pairRoom) {
    pairRoom = '';
    pairPeer = '';
    sendVia(pairVia, {t: 'pair-close'});
  }
});

// Pairing's setup choice (LOAF-433), to the device it was made with.
router.sendSetup.addListener((peer: string, mode: string) => {
  const link = links.get(peer);
  if (link && link.ready) {
    channelSend(link, {t: 'setup', mode});
  } else {
    // Not linked yet: sent once it is.
    pendingSetup.set(peer, mode);
  }
});

router.lanMessage.addListener((json: string) => {
  // Untrusted JSON, checked field by field where it is used.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let m: any;
  try {
    m = JSON.parse(json);
  } catch {
    return;
  }
  if (m && typeof m.t === 'string') {
    onServer(m, 'lan');
  }
});

// Open tabs and history change too often to send on each change: they go
// with every exchange, and at least this often while connected.
setInterval(() => {
  for (const link of links.values()) {
    sendState(link);
  }
}, 5 * 60 * 1000);

handler.getConfig().then(r => {
  config = r.config;
  connect();
});
