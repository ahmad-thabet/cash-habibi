// Egress guard for the e2e server process (#135). Preloaded with `node --import`. Outbound sockets may only go to
// loopback, a unix socket, or a host listed in EGRESS_ALLOW (comma separated; start-server adds the test database
// host). Anything else is destroyed with an "Egress blocked" error before a packet is sent.
import net from 'node:net';
import process from 'node:process';

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|::1|\[::1\])$/i;
const allowed = new Set(
  (process.env.EGRESS_ALLOW ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
);

function hostOf(rawArgs) {
  // Node's net.connect passes its normalized arguments as one array: [[options, cb]].
  const args = Array.isArray(rawArgs[0]) ? rawArgs[0] : rawArgs;
  const a0 = args[0];
  if (a0 && typeof a0 === 'object') {
    if (a0.path && !a0.host) return undefined;
    return a0.host ?? 'localhost';
  }
  if (typeof a0 === 'string' && Number.isNaN(Number(a0))) return undefined;
  return typeof args[1] === 'string' ? args[1] : 'localhost';
}

const original = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const host = hostOf(args);
  if (host !== undefined && !LOOPBACK.test(host) && !allowed.has(host.toLowerCase())) {
    const err = new Error(`Egress blocked: the e2e server may not connect to ${host}`);
    void Promise.resolve().then(() => this.destroy(err));
    return this;
  }
  return original.apply(this, args);
};
