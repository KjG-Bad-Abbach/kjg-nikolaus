// Temporary early-logout workaround; restore short-lived access tokens through FU-011.
const accessTokenLifespan_s = 86400;
const idleRefreshTokenLifespan_s = 86400;
const maxRefreshTokenLifespan_s = 604800;

export default ({ env }) => ({
  graphql: { enabled: false },
  "users-permissions": {
    config: {
      jwtManagement: "refresh",
      sessions: {
        accessTokenLifespan: accessTokenLifespan_s,
        idleRefreshTokenLifespan: idleRefreshTokenLifespan_s,
        maxRefreshTokenLifespan: maxRefreshTokenLifespan_s,
      },
    },
  },
  email: {
    config: {
      provider: "nodemailer",
      providerOptions: {
        host: env("SMTP_HOST"),
        port: env("SMTP_PORT"),
        auth:
          !env("SMTP_USERNAME") && !env("SMTP_PASSWORD")
            ? undefined
            : {
                user: env("SMTP_USERNAME"),
                pass: env("SMTP_PASSWORD"),
              },
        ignoreTLS: env("SMTP_IGNORE_TLS"),
        connectionTimeout: env("SMTP_CONNECTION_TIMEOUT", 5000),
        timeout: env("SMTP_TIMEOUT", 5000),
      },
      settings: {
        defaultFrom: env("SMTP_DEFAULT_FROM"),
        defaultCc: env("SMTP_DEFAULT_CC", "").trim(),
        defaultBcc: env("SMTP_DEFAULT_BCC", "").trim(),
        defaultReplyTo: env("SMTP_DEFAULT_REPLY_TO"),
      },
    },
  },
});
