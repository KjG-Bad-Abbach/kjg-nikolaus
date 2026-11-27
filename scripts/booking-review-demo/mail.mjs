import { mkdir, writeFile, readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createServer } from 'node:http';

/** @returns {Promise<void>} */
export async function captureMail(run, message) {
  const recipients = [message.to, message.cc, message.bcc].flat().filter(Boolean);
  if (
    !recipients.length ||
    recipients.some(
      (value) => typeof value !== 'string' || !/^[a-z0-9._+-]+@example\.invalid$/i.test(value),
    )
  )
    throw new Error('Capture accepts only synthetic @example.invalid recipients');
  const directory = join(run, 'captures');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(
    join(directory, `${randomUUID()}.json`),
    JSON.stringify({
      ...message,
      capturedAt: new Date().toISOString(),
    }),
    { mode: 0o600, flag: 'wx' },
  );
}

/** @returns {string} */
function escapeHtml(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character],
  );
}

/** @returns {string[]} */
function bookingLinks(text, frontendUrl) {
  return [
    ...new Set(
      (text.match(/https?:\/\/[^\s<>"'()[\]]+/g) ?? []).filter((candidate) => {
        try {
          const url = new URL(candidate);
          return (
            url.origin === frontendUrl &&
            !url.username &&
            !url.password &&
            url.pathname === '/' &&
            /^\?id=[a-z0-9]+$/i.test(url.search) &&
            !url.hash
          );
        } catch {
          return false;
        }
      }),
    ),
  ];
}

/** @returns {Promise<import('node:http').Server>} */
export async function startMailbox(run, host, port, frontendUrl) {
  const server = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'no-store');
    if (request.method !== 'GET' || !['/', '/privacy', '/legal'].includes(request.url)) {
      response.writeHead(404).end('Not found');
      return;
    }
    try {
      let body =
        '<h1>Synthetic review mailbox</h1><p>Refresh to see new captures. No email leaves this demo.</p>';
      if (request.url !== '/')
        body =
          '<h1>Synthetic legal/privacy placeholder</h1><p>No real organization or personal data. Review use only.</p>';
      else
        for (const filename of (await readdir(join(run, 'captures'))).filter((name) =>
          /^[a-f0-9-]+\.json$/.test(name),
        )) {
          const mail = JSON.parse(await readFile(join(run, 'captures', filename), 'utf8'));
          body += `<article><h2>${escapeHtml(mail.subject)}</h2><p>To: ${escapeHtml(mail.to)} — ${escapeHtml(mail.capturedAt)}</p><pre>${escapeHtml(mail.text)}</pre>`;
          for (const link of bookingLinks(mail.text ?? '', frontendUrl))
            body += `<p><a href="${escapeHtml(link)}" rel="noreferrer">Open local synthetic booking</a></p>`;
          body += '</article>';
        }
      response.end(
        `<!doctype html><html lang="en"><meta charset="utf-8"><title>Review mail</title><body>${body}</body></html>`,
      );
    } catch {
      response.writeHead(500).end('Capture unavailable; inspect this run logs.');
    }
  });
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(port, host, done);
  });
  return server;
}
