// String.raw keeps the "\" line breaks in the curl examples.
const API_DOCS_HTML = String.raw`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>Luwa API Reference</title>
  <style>
    :root {
      --bg: #f6f7f9; --card: #ffffff; --text: #1f2328; --muted: #59636e; --border: #d9dce1;
      --pre: #f1f3f5; --code: #eceff3; --link: #0277bd; --th: #f1f3f5; --note: #fff8e1; --note-border: #e8c766;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #15171c; --card: #1d2027; --text: #dde1e7; --muted: #9aa3ae; --border: #30343d;
        --pre: #121419; --code: #282c35; --link: #6cb0ff; --th: #23262e; --note: #2a2618; --note-border: #6b5a22;
      }
    }
    * { box-sizing: border-box; }
    body { font-family: system-ui, -apple-system, "Segoe UI", Arial, sans-serif; margin: 0; background: var(--bg); color: var(--text); line-height: 1.5; }
    main { max-width: 960px; margin: 0 auto; padding: 20px 16px 60px; }
    h1 { margin: 0.2em 0 0.3em; }
    h2 { margin-top: 2em; padding-bottom: 4px; border-bottom: 1px solid var(--border); }
    h3 { font-size: 1em; margin: 1.2em 0 0.4em; }
    a { color: var(--link); }
    nav { display: flex; flex-wrap: wrap; gap: 6px 14px; margin: 12px 0; }
    details { margin-bottom: 0.8em; border: 1px solid var(--border); border-radius: 4px; background: var(--card); }
    details[open] > summary { border-bottom: 1px solid var(--border); }
    summary { font-weight: bold; cursor: pointer; padding: 10px; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; list-style: none; }
    summary::-webkit-details-marker { display: none; }
    summary::before { content: "\25B8"; color: var(--muted); width: 1em; }
    details[open] > summary::before { content: "\25BE"; }
    summary .path { background: none; padding: 0; font-size: 1em; word-break: break-all; }
    summary .what { font-weight: normal; color: var(--muted); font-size: 0.92em; }
    pre { background: var(--pre); border: 1px solid var(--border); padding: 10px; border-radius: 4px; overflow-x: auto; font-size: 0.88em; }
    code { background: var(--code); padding: 1px 4px; border-radius: 3px; font-size: 0.92em; word-break: break-word; }
    pre code { background: none; padding: 0; }
    .section { padding: 4px 14px 12px; }
    .table-wrap { overflow-x: auto; }
    table { border-collapse: collapse; width: 100%; margin-top: 5px; font-size: 0.94em; }
    th, td { border: 1px solid var(--border); padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: var(--th); }
    .method { display: inline-block; padding: 2px 7px; border-radius: 3px; color: #fff; font-size: 0.85em; min-width: 3.4em; text-align: center; }
    .GET { background: #1f6feb; }
    .POST { background: #1a7f37; }
    pre.curl { background: #1b1d23; color: #e6e6e6; border-color: #1b1d23; }
    pre.curl .command { color: #a6e22e; font-weight: bold; }
    pre.curl .flag { color: #ff7aa8; }
    pre.curl .url { color: #66d9ef; }
    .note { background: var(--note); border: 1px solid var(--note-border); border-radius: 4px; padding: 8px 12px; }
    .muted { color: var(--muted); }
  </style>
</head>
<body>
<main>
  <h1>Luwa API Reference</h1>
  <p>This is the HTTP API that the <a href="https://rluwa.com/playground">Luwa playground</a> uses to run Luau, format and compile code, and make short links. You can call it yourself. There are no API keys.</p>
  <p>Base URL: <code>https://api.rluwa.com</code></p>
  <nav>
    <a href="#running">Running code</a>
    <a href="#tools">Tools</a>
    <a href="#sharing">Sharing</a>
    <a href="#rendering">Rendering</a>
  </nav>

  <h3>How requests work</h3>
  <ul>
    <li>Send POST bodies as JSON with <code>Content-Type: application/json</code>. A request body can be at most 50 MB.</li>
    <li>Errors come back as JSON in the form <code>{ "error": "message" }</code>, unless an endpoint says otherwise.</li>
    <li>Every endpoint except <code>/source/:id</code> sends <code>Access-Control-Allow-Origin: *</code>, so you can call it from a web page on any site.</li>
  </ul>

  <h3>Rate limits</h3>
  <p>Limits are counted per IP address. All requests that come from Roblox game servers share one limit. When you hit a limit you get status <code>429</code>; where the table says so, the body also has <code>retryAfter</code> (seconds) and the response has a <code>Retry-After</code> header.</p>
  <div class="table-wrap"><table>
    <tr><th>Endpoint</th><th>Limit</th></tr>
    <tr><td><code>POST /run</code></td><td>10 runs per minute (with <code>retryAfter</code>)</td></tr>
    <tr><td><code>GET /result/:token</code></td><td>120 polls per minute</td></tr>
    <tr><td><code>POST /input/:token</code>, <code>POST /button/:token</code></td><td>40 per 10 seconds, shared between the two (200 per 10 seconds for runs on a Roblox Studio worker). File chunks have their own limit of 600 per 10 seconds.</td></tr>
    <tr><td><code>POST /format</code></td><td>1 request per 0.5 seconds</td></tr>
    <tr><td><code>/bytecode</code>, <code>/ast</code></td><td>1 request per 0.5 seconds and 120 per minute, counted separately for each tool</td></tr>
    <tr><td><code>POST /share</code></td><td>10 new links per minute and 100 per day (with <code>retryAfter</code>). Sharing code that already has a link doesn't count.</td></tr>
    <tr><td><code>/render</code></td><td>30 renders and about 12 seconds of render time per minute (with <code>retryAfter</code>), and at most 2 of your renders queued at once. A render stopped for taking too long or using too much memory blocks you from rendering for 5 minutes. Repeated renders of the same image come from a cache.</td></tr>
  </table></div>

  <h2 id="running">Running code</h2>
  <p>A run takes three steps. Start it with <code>POST /run</code>, which gives you a token. Then read its output, either live from <code>GET /stream/:token</code> or by polling <code>GET /result/:token</code>. While it runs, you can send it input, click its buttons, or stop it.</p>
  <p>The server decides where the code runs: in a local <a href="https://lune-org.github.io/docs">Lune</a> sandbox, or on a Roblox server. The <code>serverNum</code> and <code>studio</code> fields in the output tell you which one ran it. A run is stopped after 6 minutes at most.</p>

  <details id="run" open>
    <summary><span class="method POST">POST</span> <code class="path">/run</code> <span class="what">Start a run</span></summary>
    <div class="section">
      <p>Starts running a Luau script and returns a token for the run.</p>
      <p>There are two ways to read the output:</p>
      <ul>
        <li><strong>Streaming</strong> (the default): open <code>GET /stream/:token</code> within 10 seconds. If no stream connects in time, the run is dropped without running. Closing the stream stops the run.</li>
        <li><strong>Polling</strong>: send <code>"stream": false</code>, then call <code>GET /result/:token</code> until <code>status</code> is no longer <code>"running"</code>. Poll at least every 30 seconds. If you stop polling for longer than that, the run is stopped with the error <code>"Client stopped polling"</code>.</li>
      </ul>
      <p><strong>Headers</strong>: <code>Content-Type: application/json</code></p>
      <p><strong>Body</strong>:</p>
      <pre>{
  "code": "print(\"hello\")",   // required, non-empty string
  "stream": false              // optional; false = polling mode
}</pre>
      <p><strong>Success</strong> (200 OK):</p>
      <pre>{ "token": "3f9c0a1b2c3d4e5f6a7b8c9d0e1f2a3b" }</pre>
      <p>The token is 32 hex characters. It is the only key for the run, so keep it private.</p>
      <p><strong>Example curl</strong> (polling mode):</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-X POST</span> \
  <span class="flag">-H</span> "Content-Type: application/json" \
  <span class="flag">-d</span> '{"code":"print(\"hello\")","stream":false}' \
  <span class="url">https://api.rluwa.com/run</span></pre>
      <p><strong>Errors</strong>:</p>
      <div class="table-wrap"><table>
        <tr><th>Status</th><th>Reason</th></tr>
        <tr><td>400</td><td><code>Missing code</code>: <code>code</code> is missing, empty, or not a string.</td></tr>
        <tr><td>400</td><td><code>Code too large after compression</code>: the compressed code is over 100 MB. The 50 MB body limit is usually hit first.</td></tr>
        <tr><td>429</td><td><code>Rate limit: max 10 runs/min. Try again in N seconds.</code> The body has <code>retryAfter</code>.</td></tr>
        <tr><td>429</td><td><code>Failed to start. Try again in N seconds.</code> Your runs are blocked for a short time, for example after recent runs crashed a server. The body has <code>retryAfter</code>.</td></tr>
        <tr><td>500</td><td>The code could not be compressed for sending.</td></tr>
      </table></div>
    </div>
  </details>

  <details id="stream">
    <summary><span class="method GET">GET</span> <code class="path">/stream/:token</code> <span class="what">Live output (Server-Sent Events)</span></summary>
    <div class="section">
      <p>Streams a run's output as <a href="https://developer.mozilla.org/docs/Web/API/Server-sent_events">Server-Sent Events</a>. In a browser, use <code>new EventSource(url)</code>. Every event's <code>data</code> is JSON. The server sends a <code>: ping</code> comment every 20 seconds to keep the connection open.</p>
      <p>Closing the connection stops the run.</p>
      <div class="table-wrap"><table>
        <tr><th>Event</th><th>Data</th></tr>
        <tr><td><code>output</code></td><td><code>{ content, isLast, runtime, serverNum, studio }</code>. <code>content</code> is all of the output so far, so each event replaces the one before it. <code>runtime</code> is in seconds. <code>serverNum</code> is <code>"Lune"</code> for local runs, otherwise the Roblox server that ran it. <code>studio</code> is <code>true</code> when a Roblox Studio worker ran it.</td></tr>
        <tr><td><code>file</code></td><td><code>{ name, type, content }</code>: a file the script produced. <code>content</code> is base64.</td></tr>
        <tr><td><code>buttons</code></td><td><code>{ buttons: [ { id, label, style, disabled } ] }</code>: the full current list of buttons the script made. Click one with <code>POST /button/:token</code>.</td></tr>
        <tr><td><code>done</code></td><td><code>{ runtime }</code>: the run finished. The stream closes after this.</td></tr>
        <tr><td><code>error</code></td><td><code>{ message }</code>: the run failed or was stopped (for example <code>"Stopped by user"</code> or <code>"Session timed out"</code>). The stream closes after this.</td></tr>
      </table></div>
      <p><strong>Example curl</strong> (<code>-N</code> turns off buffering so events show as they arrive):</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-N</span> <span class="url">https://api.rluwa.com/stream/$TOKEN</span></pre>
      <p><strong>Example stream</strong>:</p>
      <pre>event: output
data: {"content":"hello\n","isLast":true,"runtime":0.04,"serverNum":"Lune","studio":false}

event: done
data: {"runtime":0.04}</pre>
      <p><strong>Errors</strong>:</p>
      <div class="table-wrap"><table>
        <tr><th>Status</th><th>Reason</th></tr>
        <tr><td>404</td><td><code>Session not found or expired</code> (JSON, sent before the stream starts)</td></tr>
      </table></div>
    </div>
  </details>

  <details id="result">
    <summary><span class="method GET">GET</span> <code class="path">/result/:token</code> <span class="what">Poll for output</span></summary>
    <div class="section">
      <p>Returns the latest state of a run. This works for streaming runs too. After a run ends, its last result is kept for 2 minutes.</p>
      <p><strong>Success</strong> (200 OK):</p>
      <pre>{
  "token": "3f9c0a1b2c3d4e5f6a7b8c9d0e1f2a3b",
  "status": "done",
  "content": "hello\n",
  "runtime": 0.04,
  "serverNum": "Lune",
  "studio": false,
  "file": null,
  "error": null,
  "buttons": [],
  "updatedAt": 1764460800000
}</pre>
      <div class="table-wrap"><table>
        <tr><th>Field</th><th>Meaning</th></tr>
        <tr><td><code>status</code></td><td><code>"running"</code>, <code>"done"</code>, <code>"error"</code> (the run failed), or <code>"closed"</code> (stopped, timed out, or you stopped polling; the reason is in <code>error</code>)</td></tr>
        <tr><td><code>content</code></td><td>All of the output so far</td></tr>
        <tr><td><code>runtime</code>, <code>serverNum</code>, <code>studio</code></td><td>Same as in the stream's <code>output</code> event</td></tr>
        <tr><td><code>file</code></td><td>The latest file the script produced, as <code>{ name, type, content }</code> with base64 <code>content</code>, or <code>null</code></td></tr>
        <tr><td><code>error</code></td><td>Error message, or <code>null</code></td></tr>
        <tr><td><code>buttons</code></td><td>Current buttons, as <code>{ id, label, style, disabled }</code></td></tr>
        <tr><td><code>updatedAt</code></td><td>When this state last changed (Unix time in milliseconds)</td></tr>
      </table></div>
      <p><strong>Example curl</strong>:</p>
      <pre class="curl"><span class="command">curl</span> <span class="url">https://api.rluwa.com/result/$TOKEN</span></pre>
      <p><strong>Errors</strong>:</p>
      <div class="table-wrap"><table>
        <tr><th>Status</th><th>Reason</th></tr>
        <tr><td>404</td><td><code>Session not found or expired</code></td></tr>
        <tr><td>429</td><td><code>Rate limit: max 120 polls/min</code></td></tr>
      </table></div>
    </div>
  </details>

  <details id="stop">
    <summary><span class="method POST">POST</span> <code class="path">/stop/:token</code> <span class="what">Stop a run</span></summary>
    <div class="section">
      <p>Stops a run. It takes no body. It always answers 200, even if the token is unknown or the run has already ended.</p>
      <p><strong>Success</strong> (200 OK):</p>
      <pre>{ "message": "Stopped" }</pre>
      <p><strong>Example curl</strong>:</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-X POST</span> <span class="url">https://api.rluwa.com/stop/$TOKEN</span></pre>
    </div>
  </details>

  <details id="input">
    <summary><span class="method POST">POST</span> <code class="path">/input/:token</code> <span class="what">Send input or a file to a run</span></summary>
    <div class="section">
      <p>Sends text or a file to a running script, which reads it with <code>io.read()</code>.</p>
      <p><strong>Headers</strong>: <code>Content-Type: application/json</code></p>
      <p><strong>Body</strong>, in one of three forms:</p>
      <p>Text:</p>
      <pre>{ "input": "hello" }</pre>
      <p>A file in one request (<code>input</code> is base64, at most 100 MB once decoded; the 50 MB body limit applies to the base64 text):</p>
      <pre>{ "input": "aGVsbG8=", "isFile": true }</pre>
      <p>A large file in chunks. Pick any string as <code>uploadId</code>, then send chunks <code>0</code> to <code>total - 1</code> in any order:</p>
      <pre>{
  "input": "&lt;base64 chunk&gt;",
  "isFile": true,
  "isFileChunk": true,
  "uploadId": "upload-1",
  "index": 0,
  "total": 3
}</pre>
      <ul>
        <li>Each chunk can be at most 1,048,576 base64 characters. <code>total</code> must be from 1 to 1000.</li>
        <li>Each run can have up to 5 uploads in progress at once.</li>
        <li>An upload is dropped if it isn't complete 2 minutes after its first chunk.</li>
        <li>The whole file can be at most 100 MB. Sending a chunk index again doesn't count it twice.</li>
        <li>The script gets the file once the last chunk arrives.</li>
      </ul>
      <p><strong>Success</strong> (200 OK), for text or a single-request file:</p>
      <pre>{ "message": "Sent" }</pre>
      <p>For chunks, before the last one arrives, and then once the upload is complete:</p>
      <pre>{ "message": "Chunk received", "complete": false, "received": 1, "total": 3 }
{ "message": "Sent", "complete": true }</pre>
      <p><strong>Example curl</strong>:</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-X POST</span> \
  <span class="flag">-H</span> "Content-Type: application/json" \
  <span class="flag">-d</span> '{"input":"hello"}' \
  <span class="url">https://api.rluwa.com/input/$TOKEN</span></pre>
      <p><strong>Errors</strong>:</p>
      <div class="table-wrap"><table>
        <tr><th>Status</th><th>Reason</th></tr>
        <tr><td>400</td><td><code>Missing input</code>: <code>input</code> is not a string.</td></tr>
        <tr><td>400</td><td><code>File too large (max 100MB)</code></td></tr>
        <tr><td>400</td><td>Chunk problems: <code>Missing file chunk data</code>, <code>Invalid chunk metadata</code>, <code>Invalid chunk count</code>, <code>Invalid chunk index</code>, <code>Chunk too large</code>, <code>Mismatched chunk total</code>, <code>Invalid base64 chunk</code></td></tr>
        <tr><td>404</td><td><code>Session not found</code>: the run has ended or the token is wrong.</td></tr>
        <tr><td>429</td><td><code>Rate limit: max 40 inputs per 10s. Try again in N seconds.</code></td></tr>
        <tr><td>429</td><td><code>Too many active uploads</code></td></tr>
      </table></div>
    </div>
  </details>

  <details id="button">
    <summary><span class="method POST">POST</span> <code class="path">/button/:token</code> <span class="what">Click a button the script made</span></summary>
    <div class="section">
      <p>Clicks one of a run's buttons. You get button ids from the stream's <code>buttons</code> event or from the <code>buttons</code> field of <code>GET /result/:token</code>.</p>
      <p><strong>Headers</strong>: <code>Content-Type: application/json</code></p>
      <p><strong>Body</strong>:</p>
      <pre>{ "buttonId": "next" }</pre>
      <p><strong>Success</strong> (200 OK):</p>
      <pre>{ "message": "Clicked" }</pre>
      <p><strong>Example curl</strong>:</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-X POST</span> \
  <span class="flag">-H</span> "Content-Type: application/json" \
  <span class="flag">-d</span> '{"buttonId":"next"}' \
  <span class="url">https://api.rluwa.com/button/$TOKEN</span></pre>
      <p><strong>Errors</strong>:</p>
      <div class="table-wrap"><table>
        <tr><th>Status</th><th>Reason</th></tr>
        <tr><td>404</td><td><code>Session not found</code></td></tr>
        <tr><td>410</td><td><code>This button has expired</code>: the id is unknown, the button is disabled, or the run has ended.</td></tr>
        <tr><td>429</td><td><code>Rate limit: max 40 inputs per 10s. Try again in N seconds.</code> (shared with <code>/input</code>)</td></tr>
      </table></div>
    </div>
  </details>

  <h2 id="tools">Tools</h2>
  <p>These endpoints work on Luau source without running it. Each tool stops after 10 seconds.</p>

  <details id="format">
    <summary><span class="method POST">POST</span> <code class="path">/format</code> <span class="what">Format Luau with StyLua</span></summary>
    <div class="section">
      <p>Formats Luau code with <a href="https://github.com/JohnnyMorganz/StyLua">StyLua</a>, using its default settings.</p>
      <p><strong>Headers</strong>: <code>Content-Type: application/json</code></p>
      <p><strong>Body</strong>:</p>
      <pre>{ "code": "local x=1" }</pre>
      <p><strong>Success</strong> (200 OK):</p>
      <pre>{ "formatted": "local x = 1\n" }</pre>
      <p><strong>Example curl</strong>:</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-X POST</span> \
  <span class="flag">-H</span> "Content-Type: application/json" \
  <span class="flag">-d</span> '{"code":"local x=1"}' \
  <span class="url">https://api.rluwa.com/format</span></pre>
      <p><strong>Errors</strong>:</p>
      <div class="table-wrap"><table>
        <tr><th>Status</th><th>Reason</th></tr>
        <tr><td>400</td><td><code>Missing code</code></td></tr>
        <tr><td>400</td><td>StyLua's error message, for example on a syntax error, or <code>Timed out</code> after 10 seconds</td></tr>
        <tr><td>429</td><td><code>Rate limit: max 1 format request per 0.5 seconds</code></td></tr>
        <tr><td>500</td><td>The formatter could not be started</td></tr>
      </table></div>
    </div>
  </details>

  <details id="bytecode-post">
    <summary><span class="method POST">POST</span> <code class="path">/bytecode</code> <span class="what">Compile to bytecode</span></summary>
    <div class="section">
      <p>Compiles Luau with <code>luau-compile</code> and returns its output. By default you get the readable bytecode listing at optimization level 2.</p>
      <p>Hot comments in the code set the defaults: <code>--!optimize N</code>, <code>--!debug N</code>, <code>--!typeinfo N</code>, <code>--!architecture x64|a64</code>, and the output modes <code>--!native</code>, <code>--!asm</code>, <code>--!ir</code>, <code>--!remarks</code>, <code>--!binary</code>, <code>--!dump-constants</code>. Anything in <code>options</code> overrides them.</p>
      <p><strong>Headers</strong>: <code>Content-Type: application/json</code></p>
      <p><strong>Body</strong>:</p>
      <pre>{
  "code": "local x = 1 + 2\nprint(x)",   // required, at most 1 MB
  "options": {                          // optional, all fields optional
    "optimizeLevel": 2,                 // 0 to 2
    "debugLevel": 0,                    // 0 to 2
    "typeLevel": 0,                     // 0 or 1
    "output": "vm"
  }
}</pre>
      <p><code>output</code> can be one of these:</p>
      <div class="table-wrap"><table>
        <tr><th>Value</th><th>Output</th></tr>
        <tr><td><code>vm</code></td><td>Bytecode listing</td></tr>
        <tr><td><code>constants</code></td><td>Constant table dump</td></tr>
        <tr><td><code>remarks</code></td><td>Compiler remarks</td></tr>
        <tr><td><code>binary</code></td><td>Raw bytecode, returned as UTF-8 text. Bytes that aren't valid UTF-8 are replaced, so this isn't byte-exact.</td></tr>
        <tr><td><code>native-x64</code>, <code>native-a64</code></td><td>Native code generation output</td></tr>
        <tr><td><code>asm-x64</code>, <code>asm-a64</code></td><td>Native assembly</td></tr>
        <tr><td><code>ir-x64</code>, <code>ir-a64</code></td><td>Native code generator IR</td></tr>
      </table></div>
      <p><strong>Success</strong> (200 OK). <code>options</code> shows the settings that were actually used:</p>
      <pre>{
  "bytecode": "Function 0 (??):\n...",
  "options": {
    "architecture": "x64", "native": false, "asm": false, "ir": false,
    "binary": false, "remarks": false, "constants": false,
    "optimizeLevel": 2, "debugLevel": 0, "typeLevel": 0
  }
}</pre>
      <p><strong>Example curl</strong>:</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-X POST</span> \
  <span class="flag">-H</span> "Content-Type: application/json" \
  <span class="flag">-d</span> '{"code":"print(1 + 2)","options":{"optimizeLevel":1}}' \
  <span class="url">https://api.rluwa.com/bytecode</span></pre>
      <p><strong>Errors</strong>:</p>
      <div class="table-wrap"><table>
        <tr><th>Status</th><th>Reason</th></tr>
        <tr><td>400</td><td><code>Missing code</code></td></tr>
        <tr><td>400</td><td><code>Code too large (max 1024 KB)</code></td></tr>
        <tr><td>400</td><td><code>Invalid bytecode options</code> (not an object, or an unknown key), <code>optimizeLevel must be between 0 and 2</code> (and the same for the other levels), <code>Invalid bytecode output format</code></td></tr>
        <tr><td>400</td><td>The compiler's error message, for example on a syntax error</td></tr>
        <tr><td>429</td><td><code>Rate limit: max 1 bytecode request per 0.5 seconds</code> or <code>Rate limit: max 120 bytecode requests/min</code></td></tr>
        <tr><td>500</td><td>The compiler could not be started</td></tr>
        <tr><td>504</td><td><code>Timed out</code> (after 10 seconds)</td></tr>
      </table></div>
    </div>
  </details>

  <details id="bytecode-get">
    <summary><span class="method GET">GET</span> <code class="path">/bytecode</code> <span class="what">Compile to bytecode, as plain text</span></summary>
    <div class="section">
      <p>Same as <code>POST /bytecode</code>, but the code goes in the <code>code</code> query parameter and you get plain text back (<code>text/plain</code>), with no JSON wrapper. Errors are plain text too, with the same status codes. The <code>options</code> object isn't accepted here, so use hot comments in the code instead. Long code can go over URL length limits, so use POST for anything big.</p>
      <p><strong>Query</strong>: <code>code</code> (required, URL-encoded)</p>
      <p><strong>Example curl</strong>:</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-G</span> <span class="flag">--data-urlencode</span> 'code=--!optimize 1
print(1 + 2)' \
  <span class="url">https://api.rluwa.com/bytecode</span></pre>
    </div>
  </details>

  <details id="ast-post">
    <summary><span class="method POST">POST</span> <code class="path">/ast</code> <span class="what">Parse into a syntax tree</span></summary>
    <div class="section">
      <p>Parses Luau with <code>luau-ast</code>. The tree comes back as a JSON string inside the <code>ast</code> field, so parse it a second time to use it.</p>
      <p><strong>Headers</strong>: <code>Content-Type: application/json</code></p>
      <p><strong>Body</strong>:</p>
      <pre>{ "code": "local x = 1" }   // required, at most 1 MB</pre>
      <p><strong>Success</strong> (200 OK):</p>
      <pre>{ "ast": "{\"root\":{...}}" }</pre>
      <p><strong>Example curl</strong>:</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-X POST</span> \
  <span class="flag">-H</span> "Content-Type: application/json" \
  <span class="flag">-d</span> '{"code":"local x = 1"}' \
  <span class="url">https://api.rluwa.com/ast</span></pre>
      <p><strong>Errors</strong>:</p>
      <div class="table-wrap"><table>
        <tr><th>Status</th><th>Reason</th></tr>
        <tr><td>400</td><td><code>Missing code</code>, <code>Code too large (max 1024 KB)</code>, or the parser's error message if it rejects the code</td></tr>
        <tr><td>429</td><td><code>Rate limit: max 1 ast request per 0.5 seconds</code> or <code>Rate limit: max 120 ast requests/min</code></td></tr>
        <tr><td>500</td><td>The parser could not be started</td></tr>
        <tr><td>504</td><td><code>Timed out</code> (after 10 seconds)</td></tr>
      </table></div>
    </div>
  </details>

  <details id="ast-get">
    <summary><span class="method GET">GET</span> <code class="path">/ast</code> <span class="what">Parse into a syntax tree, as plain text</span></summary>
    <div class="section">
      <p>Same as <code>POST /ast</code>, but the code goes in the <code>code</code> query parameter, and the tree's JSON comes back directly as <code>text/plain</code>. Errors are plain text, with the same status codes.</p>
      <p><strong>Query</strong>: <code>code</code> (required, URL-encoded)</p>
      <p><strong>Example curl</strong>:</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-G</span> <span class="flag">--data-urlencode</span> 'code=local x = 1' \
  <span class="url">https://api.rluwa.com/ast</span></pre>
    </div>
  </details>

  <h2 id="sharing">Sharing</h2>
  <p>Short links store a playground share state for 7 days. Sharing the same state again gives back the same link and starts its 7 days over. Short links look like <code>https://s.rluwa.com/&lt;id&gt;</code> or <code>https://api.rluwa.com/s/&lt;id&gt;</code>, where the id is 20 hex characters.</p>
  <p>Source links (<code>/raw</code> and <code>/source</code>) are different. They point to code the bot saved from a run, and they only work when the server has source saving turned on.</p>

  <details id="share-post">
    <summary><span class="method POST">POST</span> <code class="path">/share</code> <span class="what">Make a short link</span></summary>
    <div class="section">
      <p>Stores a share state and returns its id. The state is what a long playground link carries after the <code>#</code>: a JSON object such as <code>{"c": "&lt;code&gt;"}</code>, compressed with raw DEFLATE, then base64url-encoded without padding. It can only contain <code>A-Z a-z 0-9 _ -</code> and can be at most 65,536 characters.</p>
      <p><strong>Headers</strong>: <code>Content-Type: application/json</code></p>
      <p><strong>Body</strong>:</p>
      <pre>{ "state": "q1YqVrJSKsjMy9dQSs7PS8tMBQA" }</pre>
      <p><strong>Success</strong> (200 OK). <code>expiresAt</code> is Unix time in milliseconds, and <code>reused</code> is <code>true</code> if this state already had a link:</p>
      <pre>{ "id": "0123456789abcdef0123", "expiresAt": 1765065600000, "reused": false, "ttlDays": 7 }</pre>
      <p><strong>Example curl</strong> (builds the state for one line of code with Python, then shares it):</p>
      <pre class="curl">STATE=$(python3 -c 'import base64,json,sys,zlib; c=zlib.compressobj(9,zlib.DEFLATED,-15); d=c.compress(json.dumps({"c":sys.argv[1]}).encode())+c.flush(); print(base64.urlsafe_b64encode(d).decode().rstrip("="))' 'print("hello")')

<span class="command">curl</span> <span class="flag">-X POST</span> \
  <span class="flag">-H</span> "Content-Type: application/json" \
  <span class="flag">-d</span> "{\"state\":\"$STATE\"}" \
  <span class="url">https://api.rluwa.com/share</span></pre>
      <p><strong>Errors</strong>:</p>
      <div class="table-wrap"><table>
        <tr><th>Status</th><th>Reason</th></tr>
        <tr><td>400</td><td><code>Missing share state</code>: <code>state</code> is missing, empty, or has characters outside base64url.</td></tr>
        <tr><td>413</td><td><code>Code too large for a short link</code>: <code>state</code> is longer than 65,536 characters.</td></tr>
        <tr><td>429</td><td><code>Too many short links. Try again later.</code> The body has <code>retryAfter</code>.</td></tr>
        <tr><td>503</td><td><code>Could not save the short link</code></td></tr>
      </table></div>
    </div>
  </details>

  <details id="share-get">
    <summary><span class="method GET">GET</span> <code class="path">/share/:id</code> <span class="what">Read a short link</span></summary>
    <div class="section">
      <p>Returns the stored state. Decode it by reversing the steps above: base64url-decode it, inflate it with raw DEFLATE, then parse the JSON. The response is sent with <code>Cache-Control: private, no-store</code>.</p>
      <p><strong>Success</strong> (200 OK):</p>
      <pre>{ "state": "q1YqVrJSKsjMy9dQSs7PS8tMBQA", "expiresAt": 1765065600000 }</pre>
      <p><strong>Example curl</strong>:</p>
      <pre class="curl"><span class="command">curl</span> <span class="url">https://api.rluwa.com/share/0123456789abcdef0123</span></pre>
      <p><strong>Errors</strong>:</p>
      <div class="table-wrap"><table>
        <tr><th>Status</th><th>Reason</th></tr>
        <tr><td>404</td><td><code>{"error":"unknown"}</code>: the id never existed or isn't in the right format.</td></tr>
        <tr><td>410</td><td><code>{"error":"expired"}</code></td></tr>
      </table></div>
    </div>
  </details>

  <details id="short-link">
    <summary><span class="method GET">GET</span> <code class="path">/s/:id</code> <span class="what">Open a short link</span></summary>
    <div class="section">
      <p>This is the link people paste. On <code>s.rluwa.com</code> it is just <code>/:id</code>.</p>
      <ul>
        <li>Browsers get a <code>302</code> redirect to <code>https://rluwa.com/playground/?s=&lt;id&gt;</code>. The playground opens the code, or says the link has expired or isn't valid.</li>
        <li>Link preview bots (Discord, Slack, X, Telegram and others, recognised by their user agent) get a small HTML page with Open Graph tags. The tags point to the preview image at <code>/s/:id.png</code>.</li>
      </ul>
      <p><strong>Example curl</strong> (shows the redirect):</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-i</span> <span class="url">https://api.rluwa.com/s/0123456789abcdef0123</span></pre>
    </div>
  </details>

  <details id="short-link-png">
    <summary><span class="method GET">GET</span> <code class="path">/s/:id.png</code> <span class="what">Preview image of a short link</span></summary>
    <div class="section">
      <p>Returns a PNG picture of the shared code (<code>image/png</code>). An expired or unknown id gets a notice image instead. The image of a live link is cached for a day (<code>Cache-Control: public, max-age=86400</code>), and a notice for 10 minutes.</p>
      <p><strong>Example curl</strong>:</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-o</span> preview.png <span class="url">https://api.rluwa.com/s/0123456789abcdef0123.png</span></pre>
      <p><strong>Errors</strong>:</p>
      <div class="table-wrap"><table>
        <tr><th>Status</th><th>Reason</th></tr>
        <tr><td>404</td><td>The image could not be drawn (the body is empty)</td></tr>
      </table></div>
    </div>
  </details>

  <details id="raw">
    <summary><span class="method GET">GET</span> <code class="path">/raw/:id</code> <span class="what">Source of a saved run, as plain text</span></summary>
    <div class="section">
      <p>Returns the Luau source the bot saved for a run, as <code>text/plain</code>. Saved sources are kept for 24 hours by default.</p>
      <p>This endpoint always answers 200. If the id is unknown or has expired, the body is a Luau line instead, so that pasting it into an editor shows the problem when you run it. The <code>X-Source-Status</code> header tells you which case it was:</p>
      <div class="table-wrap"><table>
        <tr><th>Case</th><th>Body</th><th><code>X-Source-Status</code></th></tr>
        <tr><td>Found</td><td>The source</td><td>(not sent)</td></tr>
        <tr><td>Expired</td><td><code>error("EXPIRED")</code></td><td><code>expired</code></td></tr>
        <tr><td>Unknown, or saving is off</td><td><code>error("DOES NOT EXIST")</code></td><td><code>unknown</code></td></tr>
      </table></div>
      <p><strong>Example curl</strong>:</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-i</span> <span class="url">https://api.rluwa.com/raw/$SOURCE_ID</span></pre>
    </div>
  </details>

  <details id="source">
    <summary><span class="method GET">GET</span> <code class="path">/source/:id</code> <span class="what">Open a saved run in the playground</span></summary>
    <div class="section">
      <p>This is the link the bot hands out for a saved source. It redirects (<code>302</code>) to the playground with <code>?source=&lt;id&gt;</code>, and the playground then loads the code from <code>/raw/:id</code>. If the playground is turned off on the server, this answers like <code>/raw/:id</code> instead. Unlike every other endpoint, it doesn't send CORS headers.</p>
      <p><strong>Example curl</strong>:</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-i</span> <span class="url">https://api.rluwa.com/source/$SOURCE_ID</span></pre>
    </div>
  </details>

  <h2 id="rendering">Rendering</h2>
  <p>These endpoints turn LaTeX math, a Graphviz DOT graph or a table into an image. LaTeX is rendered with MathJax in math mode. It supports <code>amsmath</code> and most common packages, plus simple <code>tabular</code> (no <code>\multicolumn</code>), but not whole documents, TikZ, or links and styling commands such as <code>\href</code>, <code>\style</code> and <code>\class</code>. DOT is rendered with Graphviz; links and images in a graph are dropped, and <code>peripheries</code> can be at most 10. Tables take Markdown or a list of rows.</p>
  <p>Images have a transparent background unless you set <code>background</code>. They are scaled down to fit inside 2048 &times; 2048 px, and each render has 3 seconds to finish.</p>

  <details id="render" open>
    <summary><span class="method POST">POST</span> <code class="path">/render</code> <span class="what">Render LaTeX, DOT or a table to an image</span></summary>
    <div class="section">
      <p><strong>Headers</strong>: <code>Content-Type: application/json</code></p>
      <p><strong>Body</strong>:</p>
      <pre>{
  "format": "latex",          // required: "latex", "dot" or "table"
  "source": "\\frac{a}{b}",   // required: TeX (at most 4000 characters), DOT (at most 20000),
                              //   or for a table, Markdown text or a list of rows
  "options": {                // optional, all fields optional
    "size": 32,
    "color": "#000000",
    "background": "transparent",
    "padding": 8,
    "display": true,
    "type": "png"
  }
}</pre>
      <div class="table-wrap"><table>
        <tr><th>Option</th><th>Default</th><th>Meaning</th></tr>
        <tr><td><code>size</code></td><td><code>32</code></td><td>For LaTeX, the font size in px. For DOT, a scale factor where 32 means 1&times;.</td></tr>
        <tr><td><code>color</code></td><td><code>"#000000"</code></td><td>Ink colour, as <code>#rrggbb</code></td></tr>
        <tr><td><code>background</code></td><td><code>"transparent"</code></td><td><code>#rrggbb</code> or <code>"transparent"</code></td></tr>
        <tr><td><code>padding</code></td><td><code>8</code></td><td>Space around the image, in px</td></tr>
        <tr><td><code>display</code></td><td><code>true</code></td><td>LaTeX only: <code>true</code> for display style, <code>false</code> for inline style</td></tr>
        <tr><td><code>type</code></td><td><code>"png"</code></td><td><code>"png"</code> or <code>"svg"</code></td></tr>
        <tr><td><code>engine</code></td><td><code>"dot"</code></td><td>DOT only: the Graphviz layout, one of <code>dot</code>, <code>neato</code>, <code>fdp</code>, <code>sfdp</code>, <code>circo</code>, <code>twopi</code>, <code>osage</code>, <code>patchwork</code></td></tr>
        <tr><td><code>header</code></td><td>see meaning</td><td>Tables only: bold, shaded first row. On by default for Markdown with a <code>|---|</code> line, off for a list of rows.</td></tr>
      </table></div>
      <p>A table source is either Markdown, where <code>:--</code>, <code>:-:</code> and <code>--:</code> in the separator line set the column alignment, or a list of rows such as <code>[["Name","Score"],["Alice",1200]]</code>. Tables can have up to 100 rows and 20 columns, with up to 300 characters per cell.</p>
      <p><strong>Success</strong> (200 OK): the image itself, as <code>image/png</code> or <code>image/svg+xml</code>.</p>
      <p><strong>Example curl</strong> (LaTeX):</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-X POST</span> \
  <span class="flag">-H</span> "Content-Type: application/json" \
  <span class="flag">-d</span> '{"format":"latex","source":"\\frac{a}{b}","options":{"size":48}}' \
  <span class="flag">-o</span> fraction.png \
  <span class="url">https://api.rluwa.com/render</span></pre>
      <p><strong>Example curl</strong> (DOT, as SVG):</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-X POST</span> \
  <span class="flag">-H</span> "Content-Type: application/json" \
  <span class="flag">-d</span> '{"format":"dot","source":"digraph { a -&gt; b }","options":{"type":"svg"}}' \
  <span class="flag">-o</span> graph.svg \
  <span class="url">https://api.rluwa.com/render</span></pre>
      <p><strong>Errors</strong> (JSON <code>{ "error": "message" }</code>):</p>
      <div class="table-wrap"><table>
        <tr><th>Status</th><th>Reason</th></tr>
        <tr><td>400</td><td>Bad options, or LaTeX or DOT that can't be rendered. The message says what is wrong.</td></tr>
        <tr><td>413</td><td>The source is too big: over 4000 characters for LaTeX, 20000 for DOT, or a table past its row, column or cell limits.</td></tr>
        <tr><td>429</td><td>Rate limited. The body has <code>retryAfter</code> in seconds.</td></tr>
        <tr><td>503</td><td>The renderer is busy, or the render took longer than 3 seconds.</td></tr>
      </table></div>
    </div>
  </details>

  <details id="render-latex">
    <summary><span class="method GET">GET</span> <code class="path">/render/latex</code> <span class="what">LaTeX image you can put in an &lt;img&gt;</span></summary>
    <div class="section">
      <p>Does the same as <code>POST /render</code> with <code>"format": "latex"</code>, but everything goes in the URL. That means you can use it directly as an image source:</p>
      <pre>&lt;img src="https://api.rluwa.com/render/latex?src=E%3Dmc%5E2&amp;size=48" alt="E=mc^2"&gt;</pre>
      <p><strong>Query</strong>: <code>src</code> (required, URL-encoded TeX), and optionally <code>size</code>, <code>color</code>, <code>background</code>, <code>display</code> and <code>type</code>, which mean the same as the options above. Encode the <code>#</code> in a colour as <code>%23</code>, for example <code>color=%23ff0000</code>.</p>
      <p><strong>Example curl</strong> (<code>--data-urlencode</code> takes care of the encoding):</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-G</span> \
  <span class="flag">--data-urlencode</span> 'src=\sum_{n=1}^{\infty} \frac{1}{n^2} = \frac{\pi^2}{6}' \
  <span class="flag">--data-urlencode</span> 'color=#ffffff' \
  <span class="flag">-o</span> basel.png \
  <span class="url">https://api.rluwa.com/render/latex</span></pre>
      <p><strong>Errors</strong>: the same as <code>POST /render</code>.</p>
    </div>
  </details>

  <details id="render-dot">
    <summary><span class="method GET">GET</span> <code class="path">/render/dot</code> <span class="what">Graphviz image you can put in an &lt;img&gt;</span></summary>
    <div class="section">
      <p>Does the same as <code>POST /render</code> with <code>"format": "dot"</code>, with everything in the URL.</p>
      <pre>&lt;img src="https://api.rluwa.com/render/dot?src=digraph%7Ba-%3Eb%7D" alt="a points to b"&gt;</pre>
      <p><strong>Query</strong>: <code>src</code> (required, URL-encoded DOT), and optionally <code>size</code>, <code>color</code>, <code>background</code> and <code>type</code>, which mean the same as the options above.</p>
      <p><strong>Example curl</strong>:</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-G</span> \
  <span class="flag">--data-urlencode</span> 'src=digraph { rankdir=LR; start -&gt; run -&gt; done }' \
  <span class="flag">--data-urlencode</span> 'type=svg' \
  <span class="flag">-o</span> flow.svg \
  <span class="url">https://api.rluwa.com/render/dot</span></pre>
      <p><strong>Errors</strong>: the same as <code>POST /render</code>.</p>
    </div>
  </details>

  <details id="render-table">
    <summary><span class="method GET">GET</span> <code class="path">/render/table</code> <span class="what">Table image you can put in an &lt;img&gt;</span></summary>
    <div class="section">
      <p>Does the same as <code>POST /render</code> with <code>"format": "table"</code>. The <code>src</code> is a Markdown table, URL-encoded.</p>
      <p><strong>Query</strong>: <code>src</code> (required), and optionally <code>size</code>, <code>color</code>, <code>background</code>, <code>header</code> and <code>type</code>.</p>
      <p><strong>Example curl</strong>:</p>
      <pre class="curl"><span class="command">curl</span> <span class="flag">-G</span> \
  <span class="flag">--data-urlencode</span> 'src=| Name | Score |
|:--|--:|
| Alice | 1200 |
| Bob | 950 |' \
  <span class="flag">-o</span> scores.png \
  <span class="url">https://api.rluwa.com/render/table</span></pre>
      <p><strong>Errors</strong>: the same as <code>POST /render</code>.</p>
    </div>
  </details>

  <p class="muted" style="margin-top:3em">Luwa runs Luau for Discord and the web. Try the API from the <a href="https://rluwa.com/playground">playground</a>.</p>
</main>
</body>
</html>
`;

function registerApiDocsRoutes(app) {
  app.get("/docs", (req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(API_DOCS_HTML);
  });
}

module.exports = { API_DOCS_HTML, registerApiDocsRoutes };
