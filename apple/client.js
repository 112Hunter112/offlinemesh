import {createWebNode} from '../uiserver/src/main/resources/web/meshnode.js';
import {powMine} from '../uiserver/src/main/resources/web/meshcore.js';

const bridge = window.webkit.messageHandlers.mesh;
const events = [], states = [];
let socket, seq = 0, node;
const $ = id => document.getElementById(id);
$('guide').open = false;
const profile = $('profile');
for (const e of [profile.previousElementSibling,profile,profile.nextElementSibling,$('tamper').closest('fieldset')]) e.hidden = true;
const hint = document.createElement('p');
hint.className = 'mut';
hint.textContent = 'Looking for a nearby Android device?';
document.querySelector('main').prepend(hint);

// The native stream can split or combine frames at any byte, including inside the length.
class Radio {
  constructor() {
    this.id = ++seq;
    this.readyState = 0;
    this.buf = new Uint8Array(60004);
    this.used = 0;
    socket = this;
    this.post('scan');
  }
  post(type, data = '') { bridge.postMessage({id:this.id, type, data}); }
  send(bytes) {
    if (!bytes.length || bytes.length > 60000) return this.close();
    const raw = new Uint8Array(4+bytes.length);
    new DataView(raw.buffer).setUint32(0,bytes.length);
    raw.set(bytes,4);
    let str = '';
    for (let i=0;i<raw.length;i+=4096) str += String.fromCharCode(...raw.subarray(i,i+4096));
    this.post('write',btoa(str));
  }
  read(raw) {
    let offset = 0;
    while (offset < raw.length && this.readyState === 1) {
      const n = this.used < 4 ? 4 : new DataView(this.buf.buffer).getUint32(0)+4;
      if (this.used >= 4 && (n <= 4 || n > this.buf.length)) return this.close();
      const count = Math.min(raw.length-offset,n-this.used);
      for (let i=0;i<count;i++) this.buf[this.used++] = raw.charCodeAt(offset++);
      if (n > 4 && this.used === n) {
        this.used = 0;
        this.onmessage({data:this.buf.slice(4,n).buffer});
      }
    }
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.post('close');
    this.onclose?.();
  }
}
window.meshRadio = (id,type,value) => {
  if (socket?.id !== id || socket.readyState === 3) return;
  if (type === 'status') hint.textContent = value;
  if (type === 'open') { socket.readyState = 1; socket.onopen(); }
  if (type === 'read') socket.read(atob(value));
  if (type === 'close') socket.close();
};

window.OM_BACKEND = {
  onEvent: f => events.push(f), onState: f => states.push(f),
  guest: async () => null, qr: () => '',
  connect() {
    try {
      localStorage.setItem('omProbe','1');
      localStorage.removeItem('omProbe');
      node = createWebNode({url:'ble', WebSocket:Radio, handshakeMs:30000,
        storage:{get:k=>localStorage.getItem(k), set:(k,v)=>localStorage.setItem(k,v)},
        powMine: async (core,bits) => powMine(core,bits)});
      node.onEvent(ev => {
        if (ev.t === 'net' || ev.t === 'snapshot') {
          hint.hidden = node.connected;
          states.forEach(f=>f(node.connected));
        }
        if (ev.t !== 'error') events.forEach(f=>f(ev));
      });
      document.addEventListener('visibilitychange',()=>{ if (!document.hidden) node.wake(); });
    } catch (e) { hint.textContent = 'Could not start the local message store. Check available storage.'; console.error(e); }
  },
  async send(cmd) {
    const r = node.cmd(cmd);
    if (!r.ok) throw new Error(r.error);
  }
};
