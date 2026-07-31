#!/usr/bin/env node
/**
 * GR Group — SMS Consent Capture Server
 *
 * Serves a consent opt-in page AND records every opt-in to consents.csv with a
 * timestamp, the contact's IP, and the EXACT disclaimer version they agreed to.
 * That CSV is what server.js reads to set phone_outreach_ok = true.
 *
 * WHY a recorded CSV and not just a checkbox: "prior express written consent"
 * means you can later show WHO agreed, to WHAT wording, and WHEN. A timestamped
 * row with the disclaimer text is a far stronger record than a flag in a CRM.
 *
 * RUN IT:
 *   node consent_server.js
 *   then open http://localhost:3000 in a browser to preview.
 *
 * GO LIVE (so real leads can reach it): host this on any Node host (Render,
 * Railway, a small VPS) and point an email link / your website at it. Locally it
 * only captures opt-ins from your own machine.
 *
 * IMPORTANT: the disclaimer wording below is adapted from the eXp language
 * already in your data. Confirm the FINAL wording with your broker / counsel
 * before going live — it is the thing a court reads.
 *
 * DEPLOY NOTE (2026-07-30): this is a standalone copy of consent_server.js in
 * its own folder with its own minimal package.json, meant to be deployed BY
 * ITSELF — not the whole Boldtrailmcp folder. The main folder's package.json
 * points "start" at server.js (the MCP server), which is the wrong thing to
 * run as a public web service and will not work as one. Deploy THIS folder.
 */

import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONSENT_FILE = path.join(__dirname, "consents.csv");
const PORT = process.env.PORT || 3000;
const DISCLAIMER_VERSION = "exp-grgroup-v1-2026-06";
// Once this runs on a real host, consents.csv lives on THAT machine, not
// Gus's PC — the BoldTrail MCP server reads its own local consents.csv and
// would never see opt-ins recorded here. EXPORT_TOKEN gates a read-only
// /export endpoint so the local server can pull this file on a schedule (see
// sync_remote_consents in server.js). Set EXPORT_TOKEN in the host's
// environment variables to a random string before going live — without it
// /export refuses every request rather than serving consent data with no auth.
const EXPORT_TOKEN = process.env.EXPORT_TOKEN || null;

const DISCLAIMER_TEXT =
  "By providing my phone number and checking this box, I expressly consent to " +
  "GR Group at eXp Realty, directly or through a vendor acting on its behalf, " +
  "contacting me at this number by call or text — including marketing messages " +
  "sent using automated technology — about real estate services and properties " +
  "I may buy, sell, or rent. Consent is not a condition of any purchase. Message " +
  "and data rates may apply; message frequency varies. Reply STOP to opt out at " +
  "any time, or HELP for help.";

// Ensure the CSV has a header the moment the server starts.
if (!fs.existsSync(CONSENT_FILE)) {
  fs.writeFileSync(CONSENT_FILE, "phone,name,email,timestamp,disclaimer_version,ip\n");
}

function normPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : null;
}

function csvSafe(v) {
  return `"${String(v || "").replace(/"/g, '""')}"`;
}

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Get desert listings by text — GR Group</title>
<style>
  :root{
    --ink:#1E2749; --ink-soft:#5A6175; --line:#E4E0D8;
    --paper:#FBFAF7; --card:#FFFFFF; --sun:#E8A23D; --sun-deep:#C9821F;
    --ok:#2F7D5B;
  }
  *{box-sizing:border-box}
  body{
    margin:0; font-family:"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
    color:var(--ink); background:var(--paper); line-height:1.55;
    -webkit-font-smoothing:antialiased;
  }
  .wrap{max-width:520px; margin:0 auto; padding:32px 22px 56px}
  .horizon{height:3px;border:0;background:linear-gradient(90deg,var(--sun),var(--sun-deep));border-radius:3px;margin:0 0 28px}
  .eyebrow{font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:var(--sun-deep);font-weight:600;margin:0 0 10px}
  h1{font-size:30px;line-height:1.12;letter-spacing:-.02em;margin:0 0 12px;font-weight:700}
  .lede{font-size:16px;color:var(--ink-soft);margin:0 0 26px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:24px}
  label{display:block;font-size:13px;font-weight:600;margin:0 0 6px}
  input[type=text],input[type=tel],input[type=email]{
    width:100%;padding:13px 14px;font-size:16px;border:1px solid var(--line);
    border-radius:10px;background:#fff;color:var(--ink);margin:0 0 16px;
  }
  input:focus{outline:2px solid var(--sun);outline-offset:1px;border-color:var(--sun)}
  .consent{display:flex;gap:12px;align-items:flex-start;margin:6px 0 18px}
  .consent input{margin-top:3px;width:20px;height:20px;flex:0 0 auto;accent-color:var(--sun-deep)}
  .consent .terms{font-size:12.5px;color:var(--ink-soft);line-height:1.5}
  button{
    width:100%;padding:15px;font-size:16px;font-weight:700;color:#fff;
    background:var(--ink);border:0;border-radius:11px;cursor:pointer;letter-spacing:.01em;
  }
  button:hover{background:#283460}
  button:disabled{opacity:.5;cursor:not-allowed}
  .fine{font-size:11.5px;color:var(--ink-soft);margin:16px 2px 0}
  .done{display:none;text-align:center;padding:34px 10px}
  .done h2{color:var(--ok);margin:0 0 8px}
  .err{color:#B23A2E;font-size:13px;margin:-6px 0 14px;display:none}
  @media (prefers-reduced-motion:no-preference){
    .card{animation:rise .4s ease both}
    @keyframes rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
  }
</style>
</head>
<body>
  <div class="wrap">
    <hr class="horizon">
    <p class="eyebrow">GR Group · eXp Realty · Coachella Valley</p>
    <h1>New desert listings, the moment they hit.</h1>
    <p class="lede">Get the right Coachella Valley homes sent straight to your phone — before they show up on the portals. Opt in and I'll text you matches, not noise.</p>

    <div class="card" id="formCard">
      <label for="name">Name</label>
      <input id="name" type="text" autocomplete="name" placeholder="First and last">

      <label for="phone">Mobile number</label>
      <input id="phone" type="tel" autocomplete="tel" placeholder="(760) 000-0000">

      <label for="email">Email</label>
      <input id="email" type="email" autocomplete="email" placeholder="you@email.com">

      <p class="err" id="err"></p>

      <div class="consent">
        <input id="agree" type="checkbox">
        <span class="terms" id="terms"></span>
      </div>

      <button id="send">Text me listings</button>
      <p class="fine">You can reply STOP at any time to stop texts. Standard message and data rates may apply.</p>
    </div>

    <div class="done" id="done">
      <h2>You're in.</h2>
      <p class="lede">Consent recorded. You'll start getting desert listing texts shortly — reply STOP anytime to turn them off.</p>
    </div>
  </div>

<script>
  const DISCLAIMER = ${JSON.stringify(DISCLAIMER_TEXT)};
  document.getElementById("terms").textContent = DISCLAIMER;

  const btn = document.getElementById("send");
  const err = document.getElementById("err");
  function showErr(m){ err.textContent = m; err.style.display = "block"; }

  btn.addEventListener("click", async () => {
    err.style.display = "none";
    const name = document.getElementById("name").value.trim();
    const phone = document.getElementById("phone").value.trim();
    const email = document.getElementById("email").value.trim();
    const agree = document.getElementById("agree").checked;

    if (!name) return showErr("Add your name so I know who to text.");
    if (phone.replace(/\\D/g,"").length < 10) return showErr("Enter a valid 10-digit mobile number.");
    if (!agree) return showErr("Check the box to consent to texts — that's what lets me send them.");

    btn.disabled = true; btn.textContent = "Saving…";
    try {
      const r = await fetch("/consent", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({ name, phone, email })
      });
      if (!r.ok) throw new Error("save failed");
      document.getElementById("formCard").style.display = "none";
      document.getElementById("done").style.display = "block";
    } catch(e){
      btn.disabled = false; btn.textContent = "Text me listings";
      showErr("Something went wrong saving that. Try once more.");
    }
  });
</script>
</body>
</html>`;

const server = http.createServer((req, res) => {
  if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(PAGE);
  }

  if (req.method === "POST" && req.url === "/consent") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1e5) req.destroy(); // basic guard
    });
    req.on("end", () => {
      try {
        const { name, phone, email } = JSON.parse(body || "{}");
        const n = normPhone(phone);
        if (!n) {
          res.writeHead(400, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ ok: false, error: "bad phone" }));
        }
        const ip =
          req.headers["x-forwarded-for"]?.split(",")[0].trim() ||
          req.socket.remoteAddress ||
          "";
        const row =
          [n, csvSafe(name), csvSafe(email), new Date().toISOString(), DISCLAIMER_VERSION, csvSafe(ip)].join(",") + "\n";
        fs.appendFileSync(CONSENT_FILE, row);
        console.error(`Consent recorded: ${n} (${name})`);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: e.message }));
      }
    });
    return;
  }

  if (req.method === "GET" && req.url.startsWith("/export")) {
    const token = new URL(req.url, `http://${req.headers.host}`).searchParams.get("token");
    if (!EXPORT_TOKEN || token !== EXPORT_TOKEN) {
      res.writeHead(401, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: false, error: "missing or wrong token" }));
    }
    const csv = fs.existsSync(CONSENT_FILE) ? fs.readFileSync(CONSENT_FILE, "utf8") : "";
    res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8" });
    return res.end(csv);
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
});

server.listen(PORT, () => {
  console.error(`GR Group consent server running → http://localhost:${PORT}`);
  console.error(`Recording opt-ins to: ${CONSENT_FILE}`);
  console.error(`Disclaimer version: ${DISCLAIMER_VERSION}`);
});
