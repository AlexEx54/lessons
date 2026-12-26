'use strict';

const { EventEmitter, once } = require('node:events');
const net = require('node:net');
const { createInterface } = require('node:readline');

// Receive real Nodemailer messages locally, without sending mail outside the test.
async function startSmtp(t) {
  const inbox = new EventEmitter();
  inbox.messages = [];
  const server = net.createServer(socket => {
    const recipients = [];
    let data = null;
    socket.write('220 localhost\r\n');
    createInterface({ input: socket }).on('line', line => {
      if (data && line !== '.') {
        data.push(line);
        return;
      }
      if (data) {
        const message = data.join('\n');
        const plain = message.match(/Content-Type: text\/plain[^]*?\n\n([^]*?)(?:\n--|$)/)[1];
        const text = Buffer.from(plain, 'base64').toString();
        const mail = { recipients, text, source: message };
        inbox.messages.push(mail);
        data = null;
        socket.once('close', () => inbox.emit('mail', mail));
        if (inbox.hold) return inbox.hold(() => socket.write('250 OK\r\n'));
      } else if (line.startsWith('EHLO')) {
        return socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
      } else if (line.startsWith('AUTH')) {
        return socket.write('235 OK\r\n');
      } else if (line.startsWith('RCPT TO:')) {
        if (inbox.reject) {
          socket.once('close', () => inbox.emit('rejected'));
          return socket.write('550 Rejected\r\n');
        }
        recipients.push(line.match(/<(.+)>/)[1]);
      } else if (line === 'DATA') {
        data = [];
        return socket.write('354 Send message\r\n');
      } else if (line === 'QUIT') {
        return socket.end('221 Bye\r\n');
      }
      socket.write('250 OK\r\n');
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  inbox.env = {
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String(server.address().port),
    SMTP_USER: 'sender@example.com', SMTP_PASSWORD: 'local', MAIL_FROM: 'sender@example.com',
  };
  return inbox;
}

module.exports = { startSmtp };
