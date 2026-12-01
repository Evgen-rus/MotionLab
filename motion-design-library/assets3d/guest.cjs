// Runs only INSIDE Windows Sandbox. The guest has one scene and pinned runtime packages.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const document = '/assets/scene/index.html';
const server = http.createServer((request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    let file;
    if (url.pathname === document) {
      file = path.join(__dirname, 'assets/scene/index.html');
    } else {
      const match = /^\/runtime\/node_modules\/(three(?:-[a-z0-9-]+)?)\/((?:[\w-]+\/)*[\w.-]+\.js)$/.exec(url.pathname);
      if (!match) throw Error();
      file = path.join('C:\\MotionLab\\packages', match[1], match[2]);
    }
    const bytes = fs.readFileSync(file);
    response.writeHead(200, {
      'Content-Type': file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript',
      'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'",
      'X-Content-Type-Options':'nosniff'
    });
    response.end(bytes);
  } catch {
    response.writeHead(404).end();
  }
});
server.listen(0,'127.0.0.1',() => {
  const edge = [process.env['ProgramFiles(x86)'],process.env.ProgramFiles]
    .filter(Boolean).map(p=>path.join(p,'Microsoft/Edge/Application/msedge.exe')).find(fs.existsSync);
  if (!edge) throw Error('Microsoft Edge is required in this disposable guest.');
  spawn(edge,['--no-first-run','http://127.0.0.1:'+server.address().port+document]);
});
