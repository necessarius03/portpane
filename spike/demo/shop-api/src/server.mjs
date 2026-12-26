// A tiny local server. It counts page loads, so a test can tell a tab that
// was kept alive from one that was loaded again.
import http from "node:http";
import path from "node:path";

const name = path.basename(process.cwd());
let loads = 0;
const page = () => `<!doctype html><html lang="en"><meta charset="utf-8"><title>${name}</title>
<body style="font:16px system-ui;padding:32px"><h1>${name}</h1><p>Page load number ${loads}</p>
<label>Note <input id="note" autofocus></label><script>console.log("hello from ${name}")</script></body></html>`;

http
  .createServer((req, res) => {
    if (req.url === "/loads") return res.end(String(loads));
    if (req.url !== "/") return res.writeHead(404).end();
    loads += 1;
    res.writeHead(200, { "content-type": "text/html" }).end(page());
  })
  .listen(0, "127.0.0.1", function () {
    console.log(this.address().port);
  });
