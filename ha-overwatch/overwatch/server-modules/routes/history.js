"use strict";
/* HA Overwatch server routes: the history of alarms and reports (D-092). Administrators only: the GETs are in ADMIN_ONLY_GET
 * in core/automation-monitor.js, POSTs are admin-only by default. The logic is in core/history.js.
 *   GET  /ow/history?kind=&before=     entries, newest first. kind: alarm, seen, daily or missed; before: ms, for the next page
 *   GET  /ow/history/entry?id=         one entry with its timeline
 *   GET  /ow/history/file?id=&name=    one of its pictures, or its PDF (name=pdf)
 *   GET  /ow/history/review?all=1      "To check" (core/review.js): what has to be looked at; all: ordinary visits too
 *   GET  /ow/history/review?id=        one of them with its reasons and pictures
 *   POST /ow/history/review            { ids, done }: tick them as reviewed, or take the ticks away. Answers with the list
 *   POST /ow/history/send              { id }: send its report again
 *   POST /ow/history/settings          { history_months, keep_days } */
const fs = require("fs");
const S = require("../core/shared");

function init() {}
// With the time zone of the home, so that the page and the emails say the same times.
const atHome = async list => ({ ...list, time_zone: (await S.mailOptions().catch(() => null))?.timeZone });

async function handle(req, res, pathname, requestSearch, who) {
  if (pathname !== "/ow/history" && !pathname.startsWith("/ow/history/")) return false;
  const query = new URLSearchParams(requestSearch || ""), route = `${req.method} ${pathname}`;
  try {
    if (route === "GET /ow/history") S.json(res, await atHome(S.historyList({ kind: query.get("kind") || "", before: Number(query.get("before")) || Infinity })));
    else if (route === "GET /ow/history/entry") {
      const entry = await S.historyEntry(query.get("id") || "");
      if (entry) S.json(res, entry); else S.err(res, "This entry is no longer kept", 404);
    } else if (route === "GET /ow/history/file") {
      const found = S.historyFile(query.get("id") || "", query.get("name") || "");
      if (!found) S.err(res, "This file is no longer kept", 404);
      else {
        res.writeHead(200, { "Content-Type": found.type, "Content-Length": fs.statSync(found.file).size, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff", ...(found.type === "application/pdf" && { "Content-Disposition": 'inline; filename="Overwatch report.pdf"', "Cache-Control": "no-store" }) });
        fs.createReadStream(found.file).on("error", () => res.destroy()).pipe(res);
      }
    } else if (route === "GET /ow/history/review") {
      const id = query.get("id"), item = id && await S.reviewItem(id);
      if (item) S.json(res, item); else if (id) S.err(res, "This is no longer kept", 404); else S.json(res, await atHome(S.reviewList({ ordinary: !!query.get("all") })));
    } else if (route === "POST /ow/history/review") {
      const { ids, done } = await S.readBody(req) || {};
      if (!Array.isArray(ids) || ids.length > 1000 || typeof done !== "boolean") throw new Error("Say which ones, and whether they are reviewed");
      S.reviewMark(ids.map(String), done, who?.user || "");
      S.json(res, await atHome(S.reviewList({ ordinary: !!query.get("all") })));
    } else if (route === "POST /ow/history/send") S.json(res, S.historySendAgain(String((await S.readBody(req))?.id || "")));
    else if (route === "POST /ow/history/settings") {
      const { history_months, keep_days } = await S.readBody(req) || {};
      S.saveIncidentSettings({ history_months, keep_days });
      S.historyForgetOld();
      S.json(res, await atHome(S.historyList()));
    } else return false;
  } catch (e) { S.err(res, e.message, e.status || 400); }
  return true;
}

module.exports = { init, handle };
