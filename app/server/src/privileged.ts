// Rehab Easy privileged host functions.
//
// The action worker cannot read environment variables or call arbitrary
// third-party APIs, so the Brevo email send lives here on the host.
//
// Where the Brevo API key comes from, in order:
//  1. The BREVO_API_KEY environment variable of the artifact server, when
//     one is set.
//  2. The saved `custom.brevo` connector credential. The host asks the
//     local credential service (authd) for that credential's surrogate
//     and sends the surrogate as the `api-key` header; the egress proxy
//     swaps the surrogate for the real key on the way out to
//     api.brevo.com, the connector's one registered host. The real key
//     itself never reaches this process, the database, the client, or
//     any log — only the short-lived surrogate is handled here, exactly
//     as the connector's own helper script handles it.
//
// When neither source yields a key, sendOtpEmail reports sent:false and
// the app keeps showing the code in its on-screen test box, exactly as
// before — a delivery problem never blocks a login or sign-up.

import { createConnection } from "node:net";

import {
  definePrivilegedContracts,
  definePrivilegedHandlers,
  z,
} from "@hatch/space-sdk";

export const privileged = definePrivilegedContracts({
  emailOtpStatus: {
    request: z.object({}),
    response: z.object({
      configured: z.boolean(),
      fromEmail: z.string(),
    }),
    capabilities: ["env.read"],
    timeoutMs: 10000,
  },
  sendOtpEmail: {
    request: z.object({
      to: z.string().trim().min(3).max(200),
      code: z.string().trim().length(6),
      purpose: z.enum(["signup", "login", "delete_patient", "change_pin", "forgot_pin"]),
    }),
    response: z.object({
      sent: z.boolean(),
      detail: z.string(),
    }),
    capabilities: ["network.https", "env.read"],
    timeoutMs: 20000,
  },
});

const PURPOSE_TEXT: Record<string, string> = {
  signup: "to finish signing up",
  login: "to log in",
  delete_patient: "to confirm deleting a patient record",
  change_pin: "to change your PIN",
  forgot_pin: "to reset your PIN",
};

// Asks the local credential service for the saved Brevo connector's
// surrogate over its unix socket — the same request the connector's
// brevo.py helper makes. Returns "" when the service or the credential
// is unavailable. The returned value is a surrogate (prefix "hsurr:"),
// never the real API key.
async function brevoConnectorSurrogate(): Promise<string> {
  const socketPath =
    process.env.JARVIS_AUTHD_SOCK?.trim() || "/run/hatch/auth/authd.sock";
  const body = JSON.stringify({ name: "custom.brevo" });
  const raw = await new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const socket = createConnection({ path: socketPath });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("credential service timed out"));
    }, 5000);
    socket.on("connect", () => {
      socket.write(
        "POST /v1/credentials/surrogate HTTP/1.1\r\n" +
          "Host: authd.local\r\n" +
          "Content-Type: application/json\r\n" +
          `Content-Length: ${Buffer.byteLength(body)}\r\n` +
          "Connection: close\r\n\r\n" +
          body,
      );
    });
    socket.on("data", (chunk) => chunks.push(chunk as Buffer));
    socket.on("end", () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    socket.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  }).catch(() => "");
  if (!raw) return "";
  const sep = raw.indexOf("\r\n\r\n");
  if (sep < 0) return "";
  const statusLine = raw.slice(0, raw.indexOf("\r\n"));
  if (!statusLine.includes(" 200 ")) return "";
  let payload: unknown;
  try {
    payload = JSON.parse(raw.slice(sep + 4));
  } catch {
    return "";
  }
  const credentials = (payload as { credentials?: unknown })?.credentials;
  if (!Array.isArray(credentials)) return "";
  for (const entry of credentials) {
    const e = entry as { name?: unknown; surrogate?: unknown };
    if (e?.name !== "access_token") continue;
    const surrogate = typeof e.surrogate === "string" ? e.surrogate.trim() : "";
    return surrogate.startsWith("hsurr:") ? surrogate : "";
  }
  return "";
}

// The value to send as Brevo's `api-key` header: the server environment's
// own key when one is set, otherwise the saved connector's surrogate
// (swapped for the real key by the egress proxy on the way to Brevo).
async function brevoApiKey(): Promise<string> {
  const envKey = process.env.BREVO_API_KEY?.trim() ?? "";
  if (envKey) return envKey;
  return brevoConnectorSurrogate();
}

function fromEmail(): string {
  return process.env.BREVO_FROM_EMAIL?.trim() || "rehabeasyapp@gmail.com";
}

export const privilegedHandlers = definePrivilegedHandlers(privileged, {
  async emailOtpStatus() {
    return {
      configured: (await brevoApiKey()) !== "",
      fromEmail: fromEmail(),
    };
  },
  async sendOtpEmail(args) {
    const apiKey = await brevoApiKey();
    if (!apiKey) {
      return {
        sent: false,
        detail:
          "No Brevo API key is available on the server (BREVO_API_KEY is not set and the saved Brevo connector could not be reached).",
      };
    }
    const purposeText = PURPOSE_TEXT[args.purpose] ?? "for your account";
    let res: Response;
    try {
      res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": apiKey,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          sender: { name: "Rehab Easy", email: fromEmail() },
          to: [{ email: args.to }],
          subject: "Your Rehab Easy code",
          textContent:
            `Your Rehab Easy code ${purposeText} is ${args.code}.\n\n` +
            "The code is valid for 2 minutes and can be used only once.\n" +
            "If you did not ask for this code, please ignore this email.\n\n" +
            "Rehab Easy\n" +
            "Block H 1, Johar Town, Lahore, Pakistan 54782",
          htmlContent:
            `<p>Your Rehab Easy code ${purposeText} is</p>` +
            `<p><strong style="font-size:32px;letter-spacing:6px">${args.code}</strong></p>` +
            "<p>The code is valid for 2 minutes and can be used only once.</p>" +
            "<p>If you did not ask for this code, please ignore this email.</p>" +
            '<hr style="border:none;border-top:1px solid #ddd;margin:24px 0" />' +
            '<p style="color:#666;font-size:13px">Rehab Easy<br />' +
            "Block H 1, Johar Town, Lahore, Pakistan 54782</p>",
        }),
      });
    } catch {
      return { sent: false, detail: "Could not reach the Brevo email service." };
    }
    if (!res.ok) {
      return {
        sent: false,
        detail: `Brevo refused the email (HTTP ${res.status}). Check the API key and the verified sender.`,
      };
    }
    return { sent: true, detail: "Code emailed via Brevo." };
  },
});
