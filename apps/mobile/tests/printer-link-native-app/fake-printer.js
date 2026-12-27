// Stands for a printer on port 9100: `node fake-printer.js`. An Android emulator reaches it at 10.0.2.2.
// The first bytes of a connection choose how it behaves; each connection prints what it received.
const { Buffer } = require('node:buffer');
const net = require('node:net');
const { createHash } = require('node:crypto');

net.createServer({ allowHalfOpen: true }, (socket) => {
  const chunks = [];
  let mode;
  const report = (event) => {
    const data = Buffer.concat(chunks);
    console.log(`${mode ?? 'silent-client'} ${event} bytes=${data.length} sha=${createHash('sha256').update(data).digest('hex').slice(0, 12)}`);
  };
  socket.on('error', () => {});
  socket.on('end', () => {
    report('end');
    if (mode !== 'MUTE') socket.end();
  });
  socket.on('data', (data) => {
    if (!mode) {
      mode = data.toString('ascii', 0, 4).trim();
      socket.write(Buffer.from([0]));
      if (mode === 'STOP') socket.pause();
      return;
    }
    chunks.push(data);
    if (mode === 'HALF' && Buffer.concat(chunks).length > 60_000) socket.resetAndDestroy();
  });
}).listen(9100, () => console.log('Fake printer on port 9100'));
