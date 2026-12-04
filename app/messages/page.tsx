/**
 * Messages — Master Prompt I.11 navigation, Part VII.3 (S6-22).
 *
 * The consumer↔staff message thread. The consumer posts here;
 * staff replies arrive from the staff console's case view. This is
 * an in-app thread — no message is ever recorded as sent by
 * text/email from here.
 *
 * Identity: resolved from the onboarding session (?session=) when
 * one is available; with no session the page shows no thread at
 * all and says so plainly (G-M2, P1-7: signed-out empty state —
 * no synthetic-consumer default, no demo banner — the
 * CONSUMER_SESSION_REQUIRED_MESSAGE says why instead of showing
 * an empty thread). The thread is private to the session that owns
 * it (D-S1, P0-1: /api/messages refuses without one).
 * The thread auto-loads on mount with a loading state, a
 * successful send confirms with "Message sent.", and Send is
 * disabled while the message is empty or whitespace only (the body
 * is trimmed before posting).
 */
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { NON_JSON_ERROR_MESSAGE, readJsonResponse } from "@/lib/http/safe-json";
import {
  CONSUMER_SESSION_REQUIRED_MESSAGE,
  resolveOnboardingSessionId,
  resolveSessionConsumer,
  storeOnboardingSessionId,
} from "@/lib/command-center/session";

interface ThreadMessage {
  id: string;
  sender: "consumer" | "staff";
  staffId: string | null;
  body: string;
  createdAt: string;
}

async function postJson(path: string, body: Record<string, unknown>) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await readJsonResponse(res)) ?? {};
  if (!res.ok) throw new Error(data.error ?? `Request to ${path} failed (${res.status}).`);
  return data;
}

export default function MessagesPage() {
  // Signed-out empty state (G-M2, P1-7): no consumer id until a
  // session resolves one — never the synthetic-consumer default.
  const [consumerId, setConsumerId] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ThreadMessage[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [body, setBody] = useState("");
  const [message, setMessage] = useState("");

  async function load(id: string = consumerId, sid: string | null = sessionId) {
    setLoading(true);
    try {
      const data = await fetch(
        `/api/messages?consumerId=${id}${sid ? `&sessionId=${encodeURIComponent(sid)}` : ""}`,
      ).then((r) => readJsonResponse(r));
      if (!data) throw new Error(NON_JSON_ERROR_MESSAGE);
      if (data.error) throw new Error(data.error);
      setMessages(data.messages ?? []);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    void resolveSessionConsumer(window.location.search).then((resolved) => {
      if (cancelled) return;
      if (resolved) {
        // The same id the resolver just used — the ?session= param
        // when present, otherwise the tab's stored session.
        const sid = resolveOnboardingSessionId(window.location.search);
        if (sid) storeOnboardingSessionId(sid);
        setConsumerId(resolved.consumerId);
        setSessionId(sid);
        void load(resolved.consumerId, sid);
      } else {
        // No session: the thread is private to the owning session,
        // so nothing is loaded — not even the demo thread — and the
        // page says why instead of showing an empty thread.
        setLoading(false);
        setMessage(CONSUMER_SESSION_REQUIRED_MESSAGE);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function send() {
    const trimmed = body.trim();
    if (!trimmed) return;
    if (!sessionId) {
      setMessage(CONSUMER_SESSION_REQUIRED_MESSAGE);
      return;
    }
    try {
      await postJson("/api/messages", { consumerId, body: trimmed, sessionId });
      setBody("");
      await load();
      setMessage("Message sent.");
    } catch (e) {
      setMessage((e as Error).message);
    }
  }

  return (
    <main id="main-content" className="mx-auto max-w-3xl px-4 py-8">
      <header className="mb-6">
        <p className="text-sm text-chrome">
          <Link href="/command-center" className="underline">Command Center</Link>
        </p>
        <h1 className="sr-only">Messages</h1>
        <p className="mt-1 text-chrome">
          Messages between you and your case team. Replies from your case team appear here.
        </p>
      </header>

      {message && <p className="mb-4 rounded-[28px] border border-amber-500 bg-amber-100 p-3 text-sm">{message}</p>}

      <button type="button" className="mb-4 rounded-[28px] glass-btn px-3 py-1 text-sm" onClick={() => void load()}>
        Load messages
      </button>

      {loading && messages === null ? (
        <p className="text-chrome">Loading messages…</p>
      ) : null}
      {messages && messages.length === 0 && (
        <div className="rounded-[28px] glass-panel p-5">
          <h2 className="text-lg font-semibold">No messages yet</h2>
          <p className="mt-1 text-sm text-chrome">No messages yet. Write to your case team below — questions about a finding, a letter, or a bureau response. Replies appear here.</p>
        </div>
      )}
      <ul className="space-y-2">
        {(messages ?? []).map((m) => (
          <li key={m.id} className="rounded-[28px] border border-white/25 p-3 text-sm">
            <p className="text-chrome">
              {m.sender === "consumer" ? "You" : "Case team"} · {m.createdAt}
            </p>
            <p className="mt-1 whitespace-pre-wrap">{m.body}</p>
          </li>
        ))}
      </ul>

      <div className="mt-6">
        <label className="block text-sm" htmlFor="message-body">Your message</label>
        <textarea
          id="message-body"
          className="mt-1 w-full rounded-[28px] glass-panel px-2 py-1 text-graphite"
          rows={3}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Write to your case team…"
        />
        <button
          type="button"
          className="mt-2 rounded-[28px] glass-btn-primary px-3 py-1 text-sm font-semibold disabled:opacity-50"
          disabled={body.trim().length === 0}
          onClick={() => void send()}
        >
          Send message
        </button>
      </div>
    </main>
  );
}
