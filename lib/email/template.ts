/**
 * Clarity Credit Pros email system — one branded layout for EVERY email
 * the app sends. sendEmail (lib/integrations/smtp-client.ts) wraps
 * every HTML body in `renderEmailLayout`, so no email can go out
 * unbranded and the CAN-SPAM footer is always part of the design.
 *
 * Design tokens mirror the website (lib/landing/landing.css):
 *   ground #d9dae0 · ink #15161b · body text #4a4c56 · muted #5c5e69
 *   pink fill #ff5fae (text on it #1a0b13) · neon #ff3d9a · pink text #c2185b
 *   graphite #15161b header · display font Space Grotesk · body Inter
 *
 * Email-client rules followed: table layout, inline styles (plus a
 * small <style> for responsive + dark mode where supported), 600px
 * max width, bulletproof table buttons, PNG logo (no SVG), hidden
 * preheader, absolute links only, no scripts, no remote fonts required
 * (web fonts degrade to system fonts).
 */

export const EMAIL_TOKENS = {
  ground: "#d9dae0",
  card: "#ffffff",
  ink: "#15161b",
  text: "#4a4c56",
  muted: "#5c5e69",
  hairline: "#e6e7ec",
  graphite: "#15161b",
  graphite2: "#23242c",
  onDark: "#f3f3f6",
  onDarkMuted: "#a9abb5",
  pink: "#ff5fae",
  pinkNeon: "#ff3d9a",
  pinkDeep: "#c2185b",
  pinkInk: "#1a0b13",
  pinkTint: "#fff0f7",
  pinkTintEdge: "#ffd3e8",
  amberTint: "#fff7e6",
  amberEdge: "#f5b544",
  amberInk: "#7a4a00",
  greenTint: "#ecfbf2",
  greenEdge: "#3cc27a",
  greenInk: "#14532d",
  redTint: "#fdeeee",
  redEdge: "#e5484d",
  redInk: "#7f1d1d",
} as const;

const T = EMAIL_TOKENS;
const FONT_BODY = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const FONT_DISPLAY = "'Space Grotesk', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";

/** Public origin for links and images in emails. */
export function appBaseUrl(): string {
  const raw = (process.env.PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  return /^https:\/\//.test(raw) ? raw : "https://claritycreditpros.com";
}

/** "/documents" → "https://claritycreditpros.com/documents"; absolute
 *  https and mailto/tel links pass through; anything else is dropped. */
export function absoluteUrl(href: string): string {
  const h = (href ?? "").trim();
  if (/^(https:\/\/|mailto:|tel:)/i.test(h)) return h;
  if (h.startsWith("/")) return `${appBaseUrl()}${h}`;
  return appBaseUrl();
}

export function escapeHtml(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Escapes, then keeps line breaks. */
const para = (s: string) => escapeHtml(s).replace(/\r?\n/g, "<br>");

// ---------------------------------------------------------------------
// Content blocks
// ---------------------------------------------------------------------

export type CalloutTone = "info" | "success" | "warning" | "danger";

export type EmailBlock =
  | { type: "paragraph"; text: string }
  | { type: "html"; html: string }
  | { type: "button"; label: string; href: string; secondary?: { label: string; href: string } }
  | { type: "callout"; tone?: CalloutTone; title?: string; text: string }
  | { type: "details"; title?: string; rows: [label: string, value: string][] }
  | { type: "steps"; title?: string; items: { title: string; text?: string }[] }
  | { type: "list"; items: { text: string; href?: string }[] }
  | { type: "stat"; label: string; value: string; sub?: string }
  | { type: "divider" }
  | { type: "note"; text: string };

export interface EmailContent {
  /** Inbox preview text (hidden in the body). */
  preheader?: string;
  /** Small pink label above the heading, e.g. "Case update". */
  eyebrow?: string;
  heading: string;
  blocks: EmailBlock[];
}

const P = `margin:0 0 16px 0;font-family:${FONT_BODY};font-size:16px;line-height:26px;color:${T.text};`;

function button(label: string, href: string, kind: "primary" | "secondary" = "primary"): string {
  const url = escapeHtml(absoluteUrl(href));
  const primary = kind === "primary";
  const bg = primary ? T.pink : T.card;
  const color = primary ? T.pinkInk : T.ink;
  const border = primary ? T.pink : T.hairline;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;">
<tr><td align="center" bgcolor="${bg}" style="border-radius:999px;background:${bg};border:1px solid ${border};mso-padding-alt:14px 28px;">
<a style="display:inline-block;padding:14px 28px;font-family:${FONT_DISPLAY};font-size:16px;line-height:20px;font-weight:700;color:${color};text-decoration:none;border-radius:999px;" href="${url}" target="_blank">${escapeHtml(label)}&nbsp;&rarr;</a>
</td></tr></table>`;
}

const TONES: Record<CalloutTone, { bg: string; edge: string; ink: string; label: string }> = {
  info: { bg: T.pinkTint, edge: T.pinkNeon, ink: T.ink, label: "Note" },
  success: { bg: T.greenTint, edge: T.greenEdge, ink: T.greenInk, label: "Done" },
  warning: { bg: T.amberTint, edge: T.amberEdge, ink: T.amberInk, label: "Action needed" },
  danger: { bg: T.redTint, edge: T.redEdge, ink: T.redInk, label: "Important" },
};

export function renderBlock(b: EmailBlock): string {
  switch (b.type) {
    case "paragraph":
      return `<p style="${P}">${para(b.text)}</p>`;
    case "html":
      return b.html;
    case "button":
      return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;"><tr>
<td style="padding:0 12px 0 0;">${button(b.label, b.href)}</td>
${b.secondary ? `<td class="ce-btn2">${button(b.secondary.label, b.secondary.href, "secondary")}</td>` : ""}
</tr></table>`;
    case "callout": {
      const t = TONES[b.tone ?? "info"];
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px 0;">
<tr><td style="background:${t.bg};border-left:4px solid ${t.edge};border-radius:14px;padding:16px 18px;">
<p style="margin:0 0 4px 0;font-family:${FONT_DISPLAY};font-size:13px;line-height:18px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:${t.ink};">${escapeHtml(b.title ?? t.label)}</p>
<p style="margin:0;font-family:${FONT_BODY};font-size:15px;line-height:24px;color:${t.ink};">${para(b.text)}</p>
</td></tr></table>`;
    }
    case "details":
      return `${b.title ? `<p style="margin:8px 0 8px 0;font-family:${FONT_DISPLAY};font-size:13px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:${T.muted};">${escapeHtml(b.title)}</p>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px 0;border:1px solid ${T.hairline};border-radius:14px;border-collapse:separate;">
${b.rows
  .map(
    ([k, v], i) => `<tr><td class="ce-dl-k" style="padding:12px 16px;${i ? `border-top:1px solid ${T.hairline};` : ""}font-family:${FONT_BODY};font-size:14px;line-height:20px;color:${T.muted};width:40%;vertical-align:top;">${escapeHtml(k)}</td>
<td class="ce-dl-v" style="padding:12px 16px;${i ? `border-top:1px solid ${T.hairline};` : ""}font-family:${FONT_BODY};font-size:15px;line-height:22px;color:${T.ink};font-weight:600;vertical-align:top;">${para(v)}</td></tr>`,
  )
  .join("")}
</table>`;
    case "steps":
      return `${b.title ? `<p style="margin:8px 0 12px 0;font-family:${FONT_DISPLAY};font-size:13px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:${T.muted};">${escapeHtml(b.title)}</p>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px 0;">
${b.items
  .map(
    (s, i) => `<tr><td width="40" style="vertical-align:top;padding:0 12px 14px 0;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="28" height="28" align="center" bgcolor="${T.graphite}" style="width:28px;height:28px;border-radius:999px;background:${T.graphite};font-family:${FONT_DISPLAY};font-size:13px;font-weight:700;color:${T.onDark};">${i + 1}</td></tr></table>
</td><td style="vertical-align:top;padding:2px 0 14px 0;">
<p style="margin:0;font-family:${FONT_BODY};font-size:15px;line-height:22px;font-weight:700;color:${T.ink};">${escapeHtml(s.title)}</p>
${s.text ? `<p style="margin:2px 0 0 0;font-family:${FONT_BODY};font-size:15px;line-height:22px;color:${T.text};">${para(s.text)}</p>` : ""}
</td></tr>`,
  )
  .join("")}
</table>`;
    case "list":
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px 0;">
${b.items
  .map(
    (it) => `<tr><td width="20" style="vertical-align:top;padding:9px 0 0 0;"><div style="width:8px;height:8px;border-radius:999px;background:${T.pinkNeon};line-height:8px;font-size:0;">&nbsp;</div></td>
<td style="vertical-align:top;padding:0 0 10px 0;font-family:${FONT_BODY};font-size:15px;line-height:24px;color:${T.text};">${para(it.text)}${
      it.href ? ` &nbsp;<a style="color:${T.pinkDeep};font-weight:700;text-decoration:underline;" href="${escapeHtml(absoluteUrl(it.href))}">Open</a>` : ""
    }</td></tr>`,
  )
  .join("")}
</table>`;
    case "stat":
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px 0;">
<tr><td bgcolor="${T.graphite}" style="background:${T.graphite};background-image:linear-gradient(135deg,${T.graphite2},${T.graphite});border-radius:18px;padding:20px 22px;">
<p style="margin:0 0 6px 0;font-family:${FONT_DISPLAY};font-size:12px;line-height:16px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${T.onDarkMuted};">${escapeHtml(b.label)}</p>
<p style="margin:0;font-family:${FONT_DISPLAY};font-size:30px;line-height:36px;font-weight:700;color:#ffffff;">${escapeHtml(b.value)}</p>
${b.sub ? `<p style="margin:6px 0 0 0;font-family:${FONT_BODY};font-size:14px;line-height:20px;color:${T.onDarkMuted};">${para(b.sub)}</p>` : ""}
</td></tr></table>`;
    case "divider":
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;"><tr><td style="border-top:1px solid ${T.hairline};font-size:0;line-height:0;">&nbsp;</td></tr></table>`;
    case "note":
      return `<p style="margin:0 0 12px 0;font-family:${FONT_BODY};font-size:13px;line-height:20px;color:${T.muted};">${para(b.text)}</p>`;
  }
}

/** The card's inner HTML (eyebrow, heading, blocks). Callers may pass
 *  this as sendEmail's htmlBody; sendEmail adds the layout. */
export function renderEmailBody(c: EmailContent): string {
  return `${c.preheader ? `<!--ce-preheader:${escapeHtml(c.preheader)}-->` : ""}${
    c.eyebrow
      ? `<p style="margin:0 0 10px 0;font-family:${FONT_DISPLAY};font-size:12px;line-height:16px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:${T.pinkDeep};">${escapeHtml(c.eyebrow)}</p>`
      : ""
  }<h1 class="ce-h1" style="margin:0 0 18px 0;font-family:${FONT_DISPLAY};font-size:28px;line-height:34px;font-weight:700;letter-spacing:-.01em;color:${T.ink};">${escapeHtml(c.heading)}</h1>
${c.blocks.map(renderBlock).join("\n")}`;
}

/** Plain-text twin of the same content (for the text/plain part). */
export function renderEmailText(c: EmailContent): string {
  const out: string[] = [];
  if (c.eyebrow) out.push(c.eyebrow.toUpperCase());
  out.push(c.heading, "");
  for (const b of c.blocks) {
    switch (b.type) {
      case "paragraph":
      case "note":
        out.push(b.text, "");
        break;
      case "button":
        out.push(`${b.label}: ${absoluteUrl(b.href)}`);
        if (b.secondary) out.push(`${b.secondary.label}: ${absoluteUrl(b.secondary.href)}`);
        out.push("");
        break;
      case "callout":
        out.push(`[${b.title ?? TONES[b.tone ?? "info"].label}] ${b.text}`, "");
        break;
      case "details":
        if (b.title) out.push(b.title);
        for (const [k, v] of b.rows) out.push(`- ${k}: ${v}`);
        out.push("");
        break;
      case "steps":
        if (b.title) out.push(b.title);
        b.items.forEach((s, i) => out.push(`${i + 1}. ${s.title}${s.text ? ` — ${s.text}` : ""}`));
        out.push("");
        break;
      case "list":
        for (const it of b.items) out.push(`- ${it.text}${it.href ? ` (${absoluteUrl(it.href)})` : ""}`);
        out.push("");
        break;
      case "stat":
        out.push(`${b.label}: ${b.value}${b.sub ? ` — ${b.sub}` : ""}`, "");
        break;
      case "divider":
        out.push("—", "");
        break;
      case "html":
        break;
    }
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Both parts, ready for sendEmail. */
export function renderEmail(c: EmailContent): { htmlBody: string; textBody: string } {
  return { htmlBody: renderEmailBody(c), textBody: renderEmailText(c) };
}

// ---------------------------------------------------------------------
// Layout (applied by sendEmail to every message)
// ---------------------------------------------------------------------

export interface LayoutOptions {
  subject: string;
  /** Postal address (CAN-SPAM) — required; sendEmail refuses without it. */
  postalAddress: string;
  /** Show the unsubscribe line (non-essential messages). Default true. */
  showUnsubscribe?: boolean;
}

/** Wraps a body fragment in the full branded document. Relative links
 *  become absolute; a preheader marker in the body becomes the hidden
 *  inbox preview. Idempotent: an already-wrapped body is returned as is. */
export function renderEmailLayout(bodyHtml: string, opts: LayoutOptions): string {
  if (bodyHtml.includes("data-ce-email-layout")) return bodyHtml;
  const base = appBaseUrl();
  const pre = /<!--ce-preheader:([\s\S]*?)-->/.exec(bodyHtml)?.[1] ?? "";
  const body = bodyHtml
    .replace(/<!--ce-preheader:[\s\S]*?-->/, "")
    .replace(/href="\/(?!\/)/g, `href="${base}/`)
    .replace(/<p>/g, `<p style="${P}">`)
    .replace(/<a href=/g, `<a style="color:${T.pinkDeep};font-weight:700;text-decoration:underline;" href=`);
  const address = escapeHtml(opts.postalAddress).replace(/\r?\n/g, "<br>");
  const showUnsub = opts.showUnsubscribe !== false;
  const year = new Date().getUTCFullYear();
  const link = (path: string, label: string) =>
    `<a href="${base}${path}" style="color:${T.onDarkMuted};text-decoration:underline;">${label}</a>`;

  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(opts.subject)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
  body,table,td,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
  table,td{mso-table-lspace:0;mso-table-rspace:0}
  img{-ms-interpolation-mode:bicubic;border:0;outline:none;text-decoration:none}
  a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important}
  @media only screen and (max-width:620px){
    .ce-shell{width:100%!important}
    .ce-pad{padding:28px 22px!important}
    .ce-h1{font-size:24px!important;line-height:30px!important}
    .ce-btn2{display:block!important;padding-top:10px!important}
    .ce-dl-k,.ce-dl-v{display:block!important;width:auto!important}
    .ce-dl-v{padding-top:0!important}
  }
  @media (prefers-color-scheme:dark){
    .ce-bg{background:#0d0e12!important}
    .ce-card{background:#17181e!important}
    .ce-card h1,.ce-card p,.ce-card td{color:#e9e9ee!important}
  }
  [data-ogsc] .ce-card{background:#17181e!important}
</style>
</head>
<body data-ce-email-layout="v1" class="ce-bg" style="margin:0;padding:0;width:100%;background:${T.ground};">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${T.ground};">${pre /* escaped by renderEmailBody */}${"&#847;&zwnj;&nbsp;".repeat(40)}</div>
<table role="presentation" class="ce-bg" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${T.ground}" style="background:${T.ground};">
<tr><td align="center" style="padding:28px 12px 40px 12px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="ce-shell" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;">

<!-- Hero banner -->
<tr><td class="ce-hero" bgcolor="#e9ecf4" style="background:#e9ecf4;border-radius:26px 26px 0 0;overflow:hidden;font-size:0;line-height:0;">
<a href="${base}/" target="_blank" style="display:block;text-decoration:none;"><img src="${base}/email/hero.jpg" width="600" height="338" alt="Clarity Credit Pros by Score Logic Pro LLC — Analyze · Dispute · Improve" style="display:block;width:100%;max-width:600px;height:auto;border:0;border-radius:26px 26px 0 0;font-family:${FONT_DISPLAY};font-size:22px;line-height:28px;font-weight:700;color:${T.ink};text-align:center;"></a>
</td></tr>
<tr><td height="4" bgcolor="${T.pinkNeon}" style="height:4px;line-height:4px;font-size:0;background:${T.pinkNeon};background-image:linear-gradient(90deg,#ffb3d7 0%,${T.pinkNeon} 55%,${T.pinkDeep} 100%);">&nbsp;</td></tr>

<!-- Card -->
<tr><td class="ce-card ce-pad" bgcolor="${T.card}" style="background:${T.card};border-radius:0 0 26px 26px;padding:36px 40px 28px 40px;box-shadow:0 1px 2px rgba(20,20,40,.08),0 24px 48px -20px rgba(20,20,40,.28);">
${body}
<p style="margin:20px 0 0 0;font-family:${FONT_BODY};font-size:15px;line-height:24px;color:${T.text};">— The Clarity Credit Pros team</p>
</td></tr>

<!-- Trust strip -->
<tr><td style="padding:22px 8px 6px 8px;" align="center">
<p style="margin:0;font-family:${FONT_BODY};font-size:12px;line-height:18px;color:${T.muted};">Your case data is encrypted and never sold. We will never ask for your full Social Security number or passwords by email.</p>
</td></tr>

<!-- Footer -->
<tr><td style="padding:14px 8px 0 8px;" align="center">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" bgcolor="${T.graphite}" style="background:${T.graphite};border-radius:18px;"><tr><td style="padding:18px 22px;font-family:${FONT_BODY};font-size:12px;line-height:20px;color:${T.onDarkMuted};" align="center">
${link("/command-center", "Command Center")} &nbsp;·&nbsp; ${link("/documents", "Letters")} &nbsp;·&nbsp; ${link("/tracking", "Tracking")} &nbsp;·&nbsp; ${link("/consents-settings", "Consents &amp; Settings")}<br>
${link("/privacy", "Privacy")} &nbsp;·&nbsp; ${link("/terms", "Terms")} &nbsp;·&nbsp; <a href="mailto:info@claritycreditpros.com" style="color:${T.onDarkMuted};text-decoration:underline;">info@claritycreditpros.com</a>
</td></tr></table>
<p style="margin:16px 0 0 0;font-family:${FONT_BODY};font-size:12px;line-height:18px;color:${T.muted};">Clarity Credit Pros — Score Logic Pro LLC<br>${address}</p>
<p style="margin:8px 0 0 0;font-family:${FONT_BODY};font-size:12px;line-height:18px;color:${T.muted};">You are receiving this because you have a Clarity Credit Pros account.${
    showUnsub ? ` To stop non-essential emails, unsubscribe in <a href="${base}/consents-settings" style="color:${T.muted};text-decoration:underline;">Consents &amp; Settings</a>.` : " This is an account or legal notice, sent even if you opted out of non-essential email."
  }</p>
<p style="margin:8px 0 0 0;font-family:${FONT_BODY};font-size:12px;line-height:18px;color:${T.muted};">&copy; ${year} Score Logic Pro LLC. All rights reserved.</p>
</td></tr>

</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>`;
}
