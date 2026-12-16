import { readGroups } from "@/lib/remote-mcp/config";

const entities: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
};
export const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => entities[char]);

const groupDescriptions: Record<string, string> = {
  ping: "A test tool that returns a fixed message and no PersonalHub data.",
  today:
    "What is due today, and what is overdue: for each open task, assignment deadline or project target date, its title, date, status and priority.",
  upcoming:
    "What is due from tomorrow through the next 7 days: the same fields."
};

const page = (title: string, body: string, head = "") => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>${head}
<style>
body{margin:0;font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;background:#f4f3ee;color:#1d2420}
main{max-width:30rem;margin:8vh auto;padding:0 1.25rem}
.card{background:#fffffc;border:1px solid #d6d9d0;border-radius:10px;padding:1.5rem}
h1{font-size:1.25rem;margin:0 0 .75rem}
ul{padding-left:1.1rem}
.row{display:flex;gap:.75rem;margin-top:1.25rem}
button,a.btn{font:inherit;padding:.55rem 1rem;border-radius:7px;border:1px solid #2f5d46;cursor:pointer;text-decoration:none}
button.primary{background:#2f5d46;color:#fff}
button.secondary,a.btn{background:transparent;color:#2f5d46}
.muted{color:#5d665f;font-size:.9rem}
@media (prefers-color-scheme:dark){body{background:#161b18;color:#e6e9e3}.card{background:#1d2420;border-color:#2e3631}button.secondary,a.btn{color:#7fbf9c;border-color:#7fbf9c}button.primary{background:#7fbf9c;color:#10231a;border-color:#7fbf9c}.muted{color:#9aa49c}}
</style></head><body><main><div class="card">${body}</div></main></body></html>`;

/**
 * Every field the POST handler re-validates must be a hidden input here: the
 * POST is checked against exactly what the browser sends back.
 */
export type ConsentFields = {
  client_id: string;
  redirect_uri: string;
  response_type: "code";
  code_challenge: string;
  code_challenge_method: "S256";
  state: string;
  resource: string;
};

export function consentPage(
  clientName: string,
  fields: ConsentFields,
  writeOffered = false
) {
  const hidden = Object.entries(fields)
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`
    )
    .join("");
  const items = readGroups
    .map((group) => `<li>${escapeHtml(groupDescriptions[group])}</li>`)
    .join("");
  return page(
    "Connect to PersonalHub",
    `<h1>Connect “${escapeHtml(clientName)}” to PersonalHub?</h1>
<p>${writeOffered ? "Read-only access gives this connector" : "This connector will get <strong>read-only</strong> access to"}:</p>
<ul>${items}</ul>
<p class="muted">It will not see notes, descriptions, tags, links or anything else. Titles are shared, so the assistant reads them. Read-only access cannot create, change or delete anything. You can revoke it at any time in Settings. Access ends automatically after 90 days.</p>
<form method="post" action="/oauth/authorize">${hidden}
<div class="row">
<button class="${writeOffered ? "secondary" : "primary"}" type="submit" name="decision" value="approve">Allow read-only access</button>
${writeOffered ? '<button class="primary" type="submit" name="decision" value="approve_write">Allow read and write access</button>' : ""}
<button class="secondary" type="submit" name="decision" value="deny">Cancel</button>
</div></form>${writeOffered ? writeNotice : ""}`
  );
}

const writeNotice = `<hr>
<p><strong>Read and write access</strong> also lets this connector search every task, assignment, project, note and tag with full text, and <strong>create, change, complete and delete</strong> any of them. Deletions are real. Tasks and assignments you create or change in the app reach your Google Calendar within about a minute, and deleting one removes its calendar event. Tasks and assignments created through this connector are not sent to your calendar; the connector writes its own calendar events. Every change is logged in Settings, where you can undo it. You can pause writes, pause all access, or revoke the connector there at any time, with no restart.</p>`;

export function signInPage() {
  return page(
    "Sign in to PersonalHub",
    `<h1>Sign in first</h1>
<p>Sign in to PersonalHub as the owner, then start the connection again from Claude.</p>
<p><a class="btn" href="/login">Sign in</a></p>`
  );
}

export function errorPage(message: string) {
  return page(
    "Connection problem",
    `<h1>This connection request can’t be completed</h1><p>${escapeHtml(message)}</p><p class="muted">Nothing was shared. Close this tab and try again from Claude.</p>`
  );
}

/** A same-site hop: cookies with SameSite=Strict are not sent on a cross-site first navigation. */
export function bouncePage(target: string) {
  const safe = escapeHtml(target);
  return page(
    "Continuing",
    `<p>Continuing… <a href="${safe}">Continue</a></p>`,
    `<meta http-equiv="refresh" content="0;url=${safe}">`
  );
}
