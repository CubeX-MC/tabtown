// Ephemeral Nostr discovery only. SDP and ICE are exchanged here, then
// Chromium and node-datachannel communicate directly over WebRTC.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { once } from 'node:events';

export async function signaling(local = process.env.TABTOWN_LOCAL_SIGNALING === '1') {
  if (!local) return { args:[], close() {} };
  const server = createServer();
  const clients = new Set();
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const accept = createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
    clients.add(socket);
    socket.on('close', () => clients.delete(socket));
    socket.on('error', () => socket.destroy());
    let buf = Buffer.alloc(0);
    socket.on('data', data => {
      buf = Buffer.concat([buf,data]);
      while (buf.length>=6) {
        const code = buf[0]&15, short = buf[1]&127;
        if (code===8 || short===127 || !(buf[1]&128)) return socket.destroy();
        const len = short===126 ? buf.readUInt16BE(2) : short;
        const start = short===126 ? 8 : 6;
        if (buf.length<start+len) return;
        const body = buf.subarray(start,start+len);
        for (let i=0;i<len;i++) body[i] ^= buf[start-4+i%4];
        buf = buf.subarray(start+len);
        if (code!==1) continue;
        let msg;
        try { msg = JSON.parse(body.toString()); } catch { continue; }
        if (msg[0]==='REQ') socket.sub = msg[1];
        if (msg[0]!=='EVENT') continue;
        for (const peer of clients) {
          if (peer===socket || !peer.sub) continue;
          const json = Buffer.from(JSON.stringify(['EVENT',peer.sub,msg[1]]));
          if (json.length>65535) continue;
          const head = json.length<126 ? [129,json.length] : [129,126,json.length>>8,json.length&255];
          peer.write(Buffer.concat([Buffer.from(head),json]));
        }
      }
    });
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const url = 'ws://127.0.0.1:'+server.address().port;
  return { args:['--nostr',url,'--ice-servers','[]'], relays:{nostr:[url],mqtt:[],torrent:[],stun:[]},
    close() { for (const socket of clients) socket.destroy(); server.close(); } };
}
