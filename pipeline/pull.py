#!/usr/bin/env python3
"""Pull every report attachment from the Gmail SCOTT REPORTS label via the Gmail API.

One-time setup (already done 2026-09-07): the gcloud CLI was authorized with the
gmail.readonly scope —
  gcloud auth application-default login --no-launch-browser \
    --scopes=https://www.googleapis.com/auth/gmail.readonly,https://www.googleapis.com/auth/cloud-platform
— which required marking "Google Auth Library" as a trusted app in the
mindfultech.ec Workspace admin console (Security > API controls). The refresh
token lives in ~/.config/gcloud/application_default_credentials.json and is
used silently forever after. A client_secret.json under ~/.config/scott-reports
still works as a fallback if the ADC file is ever revoked.

Then, forever after:
  python3 pipeline/pull.py        # downloads only what is new
  python3 pipeline/ingest.py ~/Projects/Scott
  python3 pipeline/build.py

Attachments land in ~/Projects/Scott/gmail-pull/ (which ingest.py walks), named
<messageId>-<original>.xlsx so re-runs never re-download or collide. Incremental
state is just "which message ids already have files on disk" — no database.
"""
import base64
import re
import json
import os
import sys
import time
from datetime import datetime

from googleapiclient.errors import HttpError

from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient.discovery import build

SCOPES = ["https://www.googleapis.com/auth/gmail.readonly"]
LABEL_NAME = "SCOTT REPORTS"
CFG = os.path.expanduser("~/.config/scott-reports")
CLIENT_SECRET = os.path.join(CFG, "client_secret.json")
TOKEN = os.path.join(CFG, "token.json")
ADC = os.path.expanduser("~/.config/gcloud/application_default_credentials.json")
OUT = os.path.expanduser("~/Projects/Scott/gmail-pull")

WANTED_EXT = (".xlsx", ".csv", ".pdf")


def credentials():
    # Preferred path: the gcloud ADC file, whose refresh token already carries
    # the gmail.readonly scope (see docstring). No browser, no interaction.
    if os.path.exists(ADC):
        creds = Credentials.from_authorized_user_file(ADC, SCOPES)
        if not creds.valid:
            creds.refresh(Request())
        return creds

    creds = None
    if os.path.exists(TOKEN):
        creds = Credentials.from_authorized_user_file(TOKEN, SCOPES)
    if creds and creds.valid:
        return creds
    if creds and creds.expired and creds.refresh_token:
        creds.refresh(Request())
    else:
        if not os.path.exists(CLIENT_SECRET):
            sys.exit("No gcloud ADC at %s and no OAuth client at %s — redo the one-time setup in the docstring."
                     % (ADC, CLIENT_SECRET))
        flow = InstalledAppFlow.from_client_secrets_file(CLIENT_SECRET, SCOPES)
        creds = flow.run_local_server(port=0, prompt="consent")
    os.makedirs(CFG, exist_ok=True)
    with open(TOKEN, "w") as fh:
        fh.write(creds.to_json())
    return creds


def run(req):
    # Gmail caps "query cost units" per minute per user; a full-mailbox pull
    # trips it. On 403/429 rate errors, and on Gmail's own transient 5xx
    # ("backendError", 2026-12-18), back off and retry instead of dying.
    delay = 4
    while True:
        try:
            return req.execute()
        except HttpError as err:
            status = err.resp.status
            rate = status in (403, 429) and b"ateLimit" in err.content
            if not (rate or status >= 500) or delay > 120:
                raise
            print("  %s — waiting %ds" % ("rate limited" if rate else "Gmail error %d" % status, delay))
            time.sleep(delay)
            delay *= 2


EXTRA_QUERIES = [
    "from:(vinartcars.com OR vinartautos.com OR mbporschelehighvalley.com) has:attachment",
    "from:notify.crmom.com has:attachment",
]

# Momentum names every store's CSV the same way, so the sender domain is the only
# thing that says which store a file belongs to. Attachments from these domains are
# saved as "<msgid>-[<domain>] <name>" and ingest.py maps the domain to a store.
TAG_DOMAINS = ("vinartcars.com", "vinartautos.com", "mbporschelehighvalley.com")


# Since 2026-11-10 Momentum sends every store's schedule from one address
# (notify.crmom.com) and names the store in the subject: "[Store Name] report".
SUBJECT_TAG_DOMAINS = ("crmom.com",)


def subject_store(msg):
    for h in (msg.get("payload") or {}).get("headers", []) or []:
        if h.get("name", "").lower() == "subject":
            m = re.match(r"\s*\[([^\]/]{2,60})\]", h.get("value", ""))
            return m.group(1).strip().lower() if m else ""
    return ""


def sender_domain(msg):
    for h in (msg.get("payload") or {}).get("headers", []) or []:
        if h.get("name", "").lower() == "from":
            m = re.search(r"@([A-Za-z0-9.-]+)", h.get("value", ""))
            return m.group(1).lower() if m else ""
    return ""


def main():
    os.makedirs(OUT, exist_ok=True)
    svc = build("gmail", "v1", credentials=credentials())

    labels = run(svc.users().labels().list(userId="me")).get("labels", [])
    label_id = next((l["id"] for l in labels if l["name"] == LABEL_NAME), None)
    if not label_id:
        sys.exit('Label "%s" not found in this mailbox.' % LABEL_NAME)

    have = {f.split("-", 1)[0] for f in os.listdir(OUT) if "-" in f}

    msg_ids, page = [], None
    while True:
        resp = run(svc.users().messages().list(
            userId="me", labelIds=[label_id], maxResults=500, pageToken=page))
        msg_ids += [m["id"] for m in resp.get("messages", [])]
        page = resp.get("nextPageToken")
        if not page:
            break

    # Momentum (Vinart Group) schedules its CSVs from per-store sender domains and
    # the Gmail filter only catches some of them, so also search by sender.
    for query in EXTRA_QUERIES:
        page = None
        while True:
            resp = run(svc.users().messages().list(userId="me", q=query, maxResults=500, pageToken=page))
            msg_ids += [m["id"] for m in resp.get("messages", []) if m["id"] not in msg_ids]
            page = resp.get("nextPageToken")
            if not page:
                break

    new_ids = [m for m in msg_ids if m not in have]
    print("label %s: %d messages, %d already pulled, %d new"
          % (LABEL_NAME, len(msg_ids), len(msg_ids) - len(new_ids), len(new_ids)))

    saved = skipped = 0
    for i, mid in enumerate(new_ids, 1):
        msg = run(svc.users().messages().get(userId="me", id=mid))

        def walk(part):
            yield part
            for sub in part.get("parts", []) or []:
                yield from walk(sub)

        got_any = False
        dom = sender_domain(msg)
        tag = "[%s] " % dom if dom.endswith(TAG_DOMAINS) else ""
        if dom.endswith(SUBJECT_TAG_DOMAINS) and subject_store(msg):
            tag = "[%s] " % subject_store(msg)
        for part in walk(msg["payload"]):
            fname = part.get("filename") or ""
            att_id = (part.get("body") or {}).get("attachmentId")
            if not fname.lower().endswith(WANTED_EXT) or not att_id:
                continue
            att = run(svc.users().messages().attachments().get(
                userId="me", messageId=mid, id=att_id))
            data = base64.urlsafe_b64decode(att["data"])
            safe = tag + fname.replace("/", "_")
            with open(os.path.join(OUT, "%s-%s" % (mid, safe)), "wb") as fh:
                fh.write(data)
            saved += 1
            got_any = True
        if not got_any:
            # remember attachment-less messages so we never refetch them
            open(os.path.join(OUT, "%s-none.empty" % mid), "w").close()
            skipped += 1
        if i % 50 == 0:
            print("  ...%d/%d messages" % (i, len(new_ids)))

    print("saved %d attachments (%d messages had none) -> %s" % (saved, skipped, OUT))

    # leave a breadcrumb for ingest.py, which builds the run log the dashboard shows
    try:
        with open(os.path.join(os.path.dirname(OUT), ".last-pull.json"), "w") as fh:
            json.dump({"at": datetime.now().strftime("%Y-%m-%d %H:%M"),
                       "messages": len(msg_ids), "new": len(new_ids),
                       "attachments": saved}, fh)
    except Exception:  # the log is a nicety; never fail a pull over it
        pass


if __name__ == "__main__":
    main()
