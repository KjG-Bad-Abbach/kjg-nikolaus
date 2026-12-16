import { once } from "node:events";
import { createRequire } from "node:module";
import { createServer, type Socket } from "node:net";
import type { Core } from "@strapi/strapi";
import { afterEach, expect, it, vi } from "vitest";
import pluginConfig from "../../config/plugins";
import application from "../../src/index";

vi.mock("../../src/provisioning", () => ({ provision: vi.fn() }));
vi.mock("../../src/utils/bookingHistory", () => ({
  registerBookingHistory: vi.fn(),
}));

const backendRequire = createRequire(__filename);
const strapiRequire = createRequire(
  backendRequire.resolve("@strapi/strapi/package.json"),
);
const emailPlugin = strapiRequire("@strapi/email/strapi-server");
const host = "127.0.0.1";
const to = "booking@example.invalid";
const messageCc = "message-cc@example.invalid";
const messageBcc = "message-bcc@example.invalid";
const globalCc = ["copy-one@example.invalid", "copy-two@example.invalid"];
const globalBcc = [
  "private-one@example.invalid",
  "private-two@example.invalid",
];

interface Delivery {
  recipients: string[];
  headers: string;
}

async function startSmtpSink(rejectRecipients: string[]): Promise<{
  port: number;
  deliveries: Delivery[];
  rejectedRecipients: string[];
  close: () => Promise<void>;
}> {
  const deliveries: Delivery[] = [];
  const rejectedRecipients: string[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.setEncoding("utf8");
    socket.write("220 loopback SMTP\r\n");
    let buffer = "";
    let recipients: string[] = [];
    let message: string[] | undefined;

    socket.on("data", (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split("\r\n");
      buffer = lines.pop()!;
      for (const line of lines) {
        if (message) {
          if (line === ".") {
            deliveries.push({
              recipients,
              headers: message
                .join("\r\n")
                .split("\r\n\r\n")[0]
                .replace(/\r\n[ \t]+/g, " "),
            });
            message = undefined;
            socket.write("250 queued\r\n");
          } else {
            message.push(line);
          }
        } else if (line.startsWith("EHLO ")) {
          socket.write("250 loopback\r\n");
        } else if (line.startsWith("MAIL FROM:")) {
          recipients = [];
          socket.write("250 OK\r\n");
        } else if (line.startsWith("RCPT TO:")) {
          const recipient = line.slice("RCPT TO:<".length, -1);
          if (rejectRecipients.includes(recipient)) {
            rejectedRecipients.push(recipient);
            socket.write("550 recipient rejected\r\n");
          } else {
            recipients.push(recipient);
            socket.write("250 OK\r\n");
          }
        } else if (line === "DATA") {
          message = [];
          socket.write("354 end with a dot\r\n");
        } else if (line === "QUIT") {
          socket.end("221 bye\r\n");
        } else {
          socket.write("500 unsupported command\r\n");
        }
      }
    });
  });
  await once(server.listen({ host, port: 0 }), "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("SMTP sink did not bind to a port");
  }
  return {
    port: address.port,
    deliveries,
    rejectedRecipients,
    async close(): Promise<void> {
      for (const socket of sockets) socket.destroy();
      await once(server.close(), "close");
    },
  };
}

async function loadEmail(
  port: number,
  copies: Record<string, string>,
): Promise<{
  send(options: Record<string, unknown>): Promise<unknown>;
  sendTemplatedEmail(
    options: { to: string },
    template: { subject: string; text: string; html: string },
    data: Record<string, string>,
  ): Promise<unknown>;
}> {
  const values: Record<string, string> = {
    SMTP_HOST: host,
    SMTP_PORT: String(port),
    SMTP_DEFAULT_FROM: "sender@example.invalid",
    SMTP_DEFAULT_REPLY_TO: "reply@example.invalid",
    ...copies,
  };
  const config = pluginConfig({
    env: (key: string, fallback?: unknown) => values[key] ?? fallback,
  }).email.config;
  const service = emailPlugin.services.email();
  const plugin = { service: () => service };
  const strapi = {
    config: {
      get: (key: string, fallback?: unknown) =>
        ({
          "plugin::email": config,
          "plugin::email.provider": config.provider,
          "plugin::email.settings": config.settings,
        })[key] ?? fallback,
    },
    plugin: () => plugin,
    service: () => ({ actionProvider: { registerMany: vi.fn() } }),
  } as unknown as Core.Strapi;
  vi.stubGlobal("strapi", strapi);
  await emailPlugin.bootstrap({ strapi });
  await application.bootstrap({ strapi });
  return service;
}

afterEach(() => vi.unstubAllGlobals());

it.each([
  {
    state: "configured",
    copies: {
      SMTP_DEFAULT_CC: ` ${globalCc.join(", ")} `,
      SMTP_DEFAULT_BCC: ` ${globalBcc.join(", ")} `,
    },
    cc: globalCc,
    bcc: globalBcc,
  },
  {
    state: "CC only",
    copies: { SMTP_DEFAULT_CC: globalCc[0] },
    cc: [globalCc[0]],
    bcc: [],
  },
  {
    state: "BCC only",
    copies: { SMTP_DEFAULT_BCC: globalBcc[0] },
    cc: [],
    bcc: [globalBcc[0]],
  },
  { state: "unset", copies: {}, cc: [], bcc: [] },
  {
    state: "blank",
    copies: { SMTP_DEFAULT_CC: "", SMTP_DEFAULT_BCC: "  \t " },
    cc: [],
    bcc: [],
  },
])(
  "send_CopiesAre($state)_Expect_OnlyIntendedSmtpRecipients",
  async ({ copies, cc, bcc }) => {
    // Arrange
    const smtp = await startSmtpSink([]);
    try {
      const service = await loadEmail(smtp.port, copies);

      // Act
      await service.send({
        to,
        cc: `Message copy <${messageCc}>`,
        bcc: [{ name: "Private copy", address: messageBcc }],
        subject: "Synthetic SMTP delivery",
        text: "Synthetic booking content.",
      });
      await emailPlugin.controllers.email.test({
        request: { body: { to } },
        send: vi.fn(),
      });

      // Assert
      expect(smtp.deliveries).toHaveLength(2);
      const [regular, adminTest] = smtp.deliveries;
      expect(regular.recipients.sort()).toEqual(
        [to, messageCc, messageBcc, ...cc, ...bcc].sort(),
      );
      expect(adminTest.recipients.sort()).toEqual([to, ...cc, ...bcc].sort());
      expect(regular.headers.match(/^Cc: (.+)$/im)?.[1].split(", ")).toEqual([
        `Message copy <${messageCc}>`,
        ...cc,
      ]);
      expect(
        adminTest.headers.match(/^Cc: (.+)$/im)?.[1].split(", ") ?? [],
      ).toEqual(cc);
      for (const { headers } of smtp.deliveries) {
        expect(headers.match(/^To: (.+)$/im)?.[1]).toBe(to);
        expect(headers).toContain("From: sender@example.invalid");
        expect(headers).toContain("Reply-To: reply@example.invalid");
        expect(headers).not.toMatch(/^bcc:/im);
        for (const address of [messageBcc, ...globalBcc]) {
          expect(headers).not.toContain(address);
        }
      }
    } finally {
      await smtp.close();
    }
  },
);

it.each([
  {
    kind: "regular",
    copies: { SMTP_DEFAULT_BCC: globalBcc[0] },
    accepted: globalBcc[0],
  },
  {
    kind: "regular",
    copies: { SMTP_DEFAULT_CC: globalCc[0] },
    accepted: globalCc[0],
  },
  {
    kind: "templated",
    copies: { SMTP_DEFAULT_BCC: globalBcc[0] },
    accepted: globalBcc[0],
  },
])(
  "send_RejectsSoleOriginalRecipient($kind)_Expect_FailureDespiteAcceptedCopy($accepted)",
  async ({ kind, copies, accepted }) => {
    // Arrange
    const smtp = await startSmtpSink([to]);
    try {
      const service = await loadEmail(smtp.port, copies);
      const template = {
        subject: "Synthetic SMTP delivery",
        text: "Synthetic content.",
        html: "<p>Synthetic content.</p>",
      };

      // Act
      const result =
        kind === "regular"
          ? service.send({ to, ...template })
          : service.sendTemplatedEmail({ to }, template, {});

      // Assert
      await expect(result).rejects.toThrow();
      expect(smtp.rejectedRecipients).toEqual([to]);
      expect(smtp.deliveries.map(({ recipients }) => recipients)).toEqual([
        [accepted],
      ]);
    } finally {
      await smtp.close();
    }
  },
);

it.each([
  {
    original: "To",
    options: { to: `${to}, "Original, also copied" <${globalBcc[0]}>` },
    accepted: [globalBcc[0]],
    rejected: to,
  },
  {
    original: "CC",
    options: { to, cc: `Message copy <${messageCc}>` },
    accepted: [messageCc, globalBcc[0]],
    rejected: to,
  },
  {
    original: "BCC",
    options: { to, bcc: [{ name: "Private copy", address: messageBcc }] },
    accepted: [messageBcc, globalBcc[0]],
    rejected: to,
  },
  {
    original: "sole To",
    options: { to },
    accepted: [to],
    rejected: globalBcc[0],
  },
])(
  "send_AcceptsOriginal($original)DespiteRejectedRecipient($rejected)_Expect_Success",
  async ({ options, accepted, rejected }) => {
    // Arrange
    const smtp = await startSmtpSink([rejected]);
    try {
      const service = await loadEmail(smtp.port, {
        SMTP_DEFAULT_BCC: globalBcc[0],
      });

      // Act
      const result = await service.send({
        ...options,
        subject: "Synthetic SMTP delivery",
        text: "Synthetic content.",
      });

      // Assert
      expect(result).toMatchObject({ accepted, rejected: [rejected] });
      expect(smtp.deliveries.map(({ recipients }) => recipients)).toEqual([
        accepted,
      ]);
    } finally {
      await smtp.close();
    }
  },
);
