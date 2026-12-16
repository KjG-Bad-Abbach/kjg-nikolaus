import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import {
  isAppointmentTimestamp,
  isCalendarDate,
  medianSlotDuration_ms,
  normalizeAppointmentTimestamp,
  resolveAppointmentPatch,
} from '@kjg/booking-completion/appointment';
import type { BookingRecord, ConfigBlockNode, ConfigData, TimeSlotRecord } from './types';

export const ADMIN_BACKEND_PORT = Number(process.env.PLAYWRIGHT_ADMIN_BACKEND_PORT ?? 13479);
export const ADMIN_BACKEND_ORIGIN = `http://127.0.0.1:${ADMIN_BACKEND_PORT}`;
export const ADMIN_FIXTURE_CONTROL = 'isolated-admin-fixture-control';
export const ADMIN_CREDENTIALS = {
  identifier: 'admin@example.test',
  password: 'fixture-password-only',
};
export const ALTERNATE_ADMIN_CREDENTIALS = {
  identifier: 'alternate-admin@example.test',
  password: 'alternate-fixture-password-only',
};

const accounts = [
  {
    credentials: ADMIN_CREDENTIALS,
    user: {
      id: 41,
      documentId: 'fixture-admin',
      username: 'admin',
      email: ADMIN_CREDENTIALS.identifier,
    },
  },
  {
    credentials: ALTERNATE_ADMIN_CREDENTIALS,
    user: {
      id: 42,
      documentId: 'fixture-alternate-admin',
      username: 'alternate-admin',
      email: ALTERNATE_ADMIN_CREDENTIALS.identifier,
    },
  },
];

export type AdminStage =
  | 'login'
  | 'role'
  | 'refresh'
  | 'sessions'
  | 'logout'
  | 'bookings'
  | 'booking-histories'
  | 'config'
  | 'time-slots'
  | 'teams'
  | 'team-write'
  | 'assignment'
  | 'preview'
  | 'send-emails';
export interface AdminFailure {
  stage: AdminStage;
  outcome:
    | number
    | 'disconnect'
    | 'unconfirmed'
    | 'disconnect-after-dispatch'
    | 'malformed-after-dispatch';
  once: boolean;
  page?: number;
}

export interface AdminSendResult {
  success: boolean;
  error?: string;
  deliveryUncertain?: true;
}

export interface AdminScenario {
  role: string;
  failures: AdminFailure[];
  bookings: Array<
    BookingRecord & {
      id: number;
      confirmation: {
        id: number;
        documentId: string;
        assigned_time_slot: AdminTimeSlot | null;
        assigned_team: Pick<AdminScenario['teams'][number], 'documentId' | 'name' | 'date'> | null;
        confirmation_sent: boolean;
        assigned_time_slot_overwrite: string | null;
        assigned_visit_duration_ms?: number | null;
        additional_hint_text: string | null;
      } | null;
    }
  >;
  bookingHistories: Array<{
    id: number;
    documentId: string;
    timestamp: string;
    booking: string;
    state: AdminScenario['bookings'][number];
  }>;
  timeSlots: AdminTimeSlot[];
  teams: Array<{ id: number; documentId: string; name: string; date: string }>;
  config: Pick<
    ConfigData,
    'id' | 'time_zone' | 'max_time_slots' | 'registration_start' | 'route_planning_deadline'
  > & {
    documentId: string;
    external_frontend_url?: string;
    final_deadline: string;
    confirmation_email_subject_template: string;
    confirmation_email_body_template: ConfigBlockNode[];
  };
  previews: Record<string, { subject: string; html: string; text: string }>;
  sendResults: Record<string, AdminSendResult>;
}

type AdminTimeSlot = Pick<
  TimeSlotRecord,
  'documentId' | 'start' | 'end' | 'available_reservations' | 'max_bookings'
> & { id: number };

interface AdminConfirmationPatch {
  booking: string;
  assigned_time_slot?: string | null;
  assigned_team?: string | null;
  assigned_time_slot_overwrite?: string | null;
  additional_hint_text?: string;
}

const customizationFields = ['assigned_time_slot_overwrite', 'additional_hint_text'];

function assertCustomizationField(field: string, value: unknown): void {
  assert.ok(customizationFields.includes(field));
  if (field === 'assigned_time_slot_overwrite')
    assert.ok(value === null || isAppointmentTimestamp(value));
  else assert.equal(typeof value, 'string');
}

export function createAdminScenario(): AdminScenario {
  const timeSlots = Array.from({ length: 3 }, (_, index) => ({
    id: index + 301,
    documentId: `admin-slot-${index + 1}`,
    start: `2030-12-05T${17 + index}:00:00.000Z`,
    end: `2030-12-05T${17 + index}:30:00.000Z`,
    max_bookings: 3,
    available_reservations: index === 1 ? 0 : 2,
  }));
  const bookings = [
    { first_name: 'Ada', last_name: 'Alpha', email: 'zebra@example.test' },
    { first_name: 'Grace', last_name: 'Bravo', email: 'acorn@example.test' },
    { first_name: 'Linus', last_name: 'Charlie', email: 'maple@example.test' },
    { first_name: 'Zoe', last_name: 'Delta', email: 'birch@example.test' },
  ].map((contact, index) => ({
    id: index + 801,
    documentId: `admin-booking-${contact.first_name.toLowerCase()}`,
    contact_person: {
      ...contact,
      phone_number: '+49 123 456789',
    },
    location: { street: 'Main Street', house_number: '1', zip_code: '93077', place: 'Bad Abbach' },
    present_location: index === 1 ? '' : 'Behind the garage',
    children: [{ name: 'Mila', identification_trait: 'Blue coat', speech: 'Very helpful' }],
    time_slots: index === 2 ? [] : timeSlots,
    additional_notes: '',
    confirmation:
      index === 0
        ? {
            id: 901,
            documentId: 'admin-confirmation-ada',
            assigned_time_slot: timeSlots[2],
            assigned_team: null,
            confirmation_sent: true,
            assigned_time_slot_overwrite: null,
            additional_hint_text: null,
          }
        : null,
  }));
  return {
    role: 'admin',
    failures: [],
    bookings,
    bookingHistories: [],
    timeSlots,
    teams: [],
    config: {
      id: 1,
      documentId: 'admin-config',
      time_zone: 'Europe/Berlin',
      max_time_slots: 3,
      route_planning_deadline: '2030-11-20T22:00:00.000Z',
      final_deadline: '2030-12-01T22:00:00.000Z',
      confirmation_email_subject_template: 'Confirmation for {{first_name}}',
      confirmation_email_body_template: [
        { type: 'paragraph', children: [{ text: 'Hello {{first_name}}', bold: true }] },
      ],
    },
    // Canned canonical output: this transport fixture deliberately has no template engine.
    previews: {
      'admin-booking-ada': {
        subject: 'Canonical Ada subject',
        html: '<!doctype html><html lang="de"><head><title>Ada</title></head><body><strong>Canonical Ada HTML</strong></body></html>',
        text: 'Canonical Ada plain text',
      },
      'admin-booking-grace': {
        subject: 'Canonical Grace subject',
        html: '<!doctype html><html lang="de"><head><title>Grace</title></head><body><strong>Canonical Grace HTML</strong></body></html>',
        text: 'Canonical Grace plain text',
      },
      'admin-booking-linus': {
        subject: 'Canonical Linus subject',
        html: '<!doctype html><html lang="de"><head><title>Linus</title></head><body><strong>Canonical Linus HTML</strong></body></html>',
        text: 'Canonical Linus plain text',
      },
      'admin-booking-zoe': {
        subject: 'Canonical Zoe subject',
        html: '<!doctype html><html lang="de"><head><title>Zoe</title></head><body><strong>Canonical Zoe HTML</strong></body></html>',
        text: 'Canonical Zoe plain text',
      },
    },
    sendResults: {},
  };
}

interface NativeSession {
  id: string;
  userId: number;
  deviceId: string;
  role: string;
  refreshToken: string;
  active: boolean;
  loginAt_s: number;
  refreshedAt_s: number;
}
interface AccessToken {
  token: string;
  sessionId: string;
  valid: boolean;
}
export interface AdminRequest {
  method: string;
  path: string;
  query: string;
  headers: IncomingHttpHeaders;
  body: unknown;
  status: number;
}
export interface AdminSnapshot {
  requests: AdminRequest[];
  violations: string[];
  sessions: NativeSession[];
  serverOutput: string;
  bookings: AdminScenario['bookings'];
  teams: AdminScenario['teams'];
  heldAssignments: number;
  heldPreviews: number;
  heldSends: number;
  heldTeamWrites: number;
  deliveries: Array<{
    bookingId: string;
    timeZone: string;
    customization: Record<string, string | null>;
    content: AdminScenario['previews'][string];
  }>;
}
export interface AdminHttpBackend {
  baseUrl: string;
  command: (input: AdminCommand) => AdminSnapshot;
  recordOutput: (output: string) => void;
  close: () => Promise<void>;
}
export type AdminCommand =
  | { action: 'reset'; scenario: AdminScenario }
  | { action: 'fail'; failure: AdminFailure }
  | { action: 'hold-assignment' | 'release-assignment' }
  | { action: 'hold-preview' | 'release-preview' }
  | { action: 'hold-send' | 'release-send' }
  | { action: 'hold-team-write' | 'release-team-write' }
  | { action: 'send-result'; bookingId: string; result: AdminSendResult }
  | { action: 'mail-zone'; timeZone: string }
  | { action: 'role'; role: 'admin' | 'authenticated' }
  | { action: 'expire-access' | 'revoke-refresh' | 'snapshot' | 'finish' };

function respond(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
}

function token(session: NativeSession, type: 'access' | 'refresh', now_s: number): string {
  const payload = {
    userId: String(session.userId),
    sessionId: session.id,
    type,
    iat: now_s,
    exp: now_s + (type === 'access' ? 600 : 86400),
  };
  const unsigned = `${Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
  return `${unsigned}.${createHmac('sha256', 'first-party-fixture-only').update(unsigned).digest('base64url')}`;
}

// Server-side JWT forwarding deliberately has no browser Origin/CORS/public-token contract.
// This fixture models pinned Strapi 5.61.1 response shapes, not its persistence or race semantics.
export async function startAdminHttpBackend(
  initial: AdminScenario,
  port: number,
): Promise<AdminHttpBackend> {
  let scenario = structuredClone(initial);
  const requests: AdminRequest[] = [];
  const violations: string[] = [];
  const sessions: NativeSession[] = [];
  const accessTokens: AccessToken[] = [];
  let nextSession = 1;
  let nextTeam = Math.max(1100, ...scenario.teams.map(({ id }) => id)) + 1;
  let serverOutput = '';
  let holdNextAssignment = false;
  const heldAssignments: Array<() => void> = [];
  let holdNextPreview = false;
  const heldPreviews: Array<() => void> = [];
  let holdNextSend = false;
  const heldSends: Array<() => void> = [];
  let holdNextTeamWrite = false;
  const heldTeamWrites: Array<() => void> = [];
  const deliveries: AdminSnapshot['deliveries'] = [];

  function snapshot(): AdminSnapshot {
    return structuredClone({
      requests,
      violations,
      sessions,
      serverOutput,
      bookings: scenario.bookings,
      teams: scenario.teams,
      heldAssignments: heldAssignments.length,
      heldPreviews: heldPreviews.length,
      heldSends: heldSends.length,
      heldTeamWrites: heldTeamWrites.length,
      deliveries,
    });
  }

  function command(input: AdminCommand): AdminSnapshot {
    if (input.action === 'reset') {
      assert.equal(violations.length, 0, 'Unacknowledged traffic violations before reset');
      assert.equal(heldAssignments.length, 0, 'Release held responses before reset');
      assert.equal(heldPreviews.length, 0, 'Release held previews before reset');
      assert.equal(heldSends.length, 0, 'Release held sends before reset');
      assert.equal(heldTeamWrites.length, 0, 'Release held team writes before reset');
      scenario = structuredClone(input.scenario);
      requests.length = 0;
      sessions.length = 0;
      accessTokens.length = 0;
      nextSession = 1;
      nextTeam = Math.max(1100, ...scenario.teams.map(({ id }) => id)) + 1;
      serverOutput = '';
      holdNextAssignment = false;
      holdNextPreview = false;
      holdNextSend = false;
      holdNextTeamWrite = false;
      deliveries.length = 0;
    } else if (input.action === 'finish') {
      if (heldAssignments.length) violations.push('Assignment response left held at teardown');
      if (heldPreviews.length) violations.push('Preview response left held at teardown');
      if (heldSends.length) violations.push('Send response left held at teardown');
      if (heldTeamWrites.length) violations.push('Team write response left held at teardown');
      const finished = snapshot();
      for (const release of heldAssignments.splice(0)) release();
      for (const release of heldPreviews.splice(0)) release();
      for (const release of heldSends.splice(0)) release();
      for (const release of heldTeamWrites.splice(0)) release();
      violations.length = 0;
      return finished;
    } else if (input.action === 'fail') {
      if (input.failure.outcome === 'unconfirmed') assert.equal(input.failure.stage, 'logout');
      if (
        typeof input.failure.outcome === 'string' &&
        input.failure.outcome.endsWith('-after-dispatch')
      )
        assert.equal(input.failure.stage, 'send-emails');
      scenario.failures.push(input.failure);
    } else if (input.action === 'send-result') {
      assert.ok(scenario.bookings.some(({ documentId }) => documentId === input.bookingId));
      assert.equal(typeof input.result.success, 'boolean');
      assert.ok(!input.result.deliveryUncertain || !input.result.success);
      scenario.sendResults[input.bookingId] = structuredClone(input.result);
    } else if (input.action === 'mail-zone') {
      new Intl.DateTimeFormat('de-DE', { timeZone: input.timeZone });
      scenario.config.time_zone = input.timeZone;
    } else if (input.action === 'role') {
      scenario.role = input.role;
      for (const session of sessions) session.role = input.role;
    } else if (input.action === 'hold-assignment') {
      assert.equal(holdNextAssignment, false);
      holdNextAssignment = true;
    } else if (input.action === 'release-assignment') {
      assert.equal(heldAssignments.length, 1, 'Expected one held assignment response');
      heldAssignments.shift()!();
    } else if (input.action === 'hold-preview') {
      assert.equal(holdNextPreview, false);
      holdNextPreview = true;
    } else if (input.action === 'release-preview') {
      assert.equal(heldPreviews.length, 1, 'Expected one held preview response');
      heldPreviews.shift()!();
    } else if (input.action === 'hold-send') {
      assert.equal(holdNextSend, false);
      holdNextSend = true;
    } else if (input.action === 'release-send') {
      assert.equal(heldSends.length, 1, 'Expected one held send response');
      heldSends.shift()!();
    } else if (input.action === 'hold-team-write') {
      assert.equal(holdNextTeamWrite, false);
      holdNextTeamWrite = true;
    } else if (input.action === 'release-team-write') {
      assert.equal(heldTeamWrites.length, 1, 'Expected one held team write response');
      heldTeamWrites.shift()!();
    } else if (input.action === 'expire-access') {
      for (const access of accessTokens) access.valid = false;
    } else if (input.action === 'revoke-refresh') {
      for (const session of sessions) session.active = false;
    } else assert.equal(input.action, 'snapshot');
    return snapshot();
  }

  function issueTokens(session: NativeSession): { jwt: string; refreshToken: string } {
    const now_s = Math.floor(Date.now() / 1000);
    session.refreshedAt_s = now_s;
    session.refreshToken = token(session, 'refresh', now_s);
    const jwt = token(session, 'access', now_s);
    accessTokens.push({ token: jwt, sessionId: session.id, valid: true });
    return { jwt, refreshToken: session.refreshToken };
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, 'http://127.0.0.1');
    const entry: AdminRequest = {
      method: request.method!,
      path: url.pathname,
      query: url.search,
      headers: request.headers,
      body: undefined,
      status: 500,
    };
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const rawBody = Buffer.concat(chunks).toString();
      entry.body = rawBody ? JSON.parse(rawBody) : undefined;
      if (url.pathname === '/__fixture') {
        assert.equal(entry.method, 'POST');
        assert.equal(url.search, '');
        assert.equal(request.headers['x-admin-fixture-control'], ADMIN_FIXTURE_CONTROL);
        respond(response, 200, command(entry.body as AdminCommand));
        return;
      }
      requests.push(entry);
      if (url.pathname.startsWith('/__preview-trap/')) {
        assert.equal(url.search, '');
        assert.equal(entry.method, 'GET');
        entry.status = 200;
        respond(response, 200, { trap: url.pathname });
        return;
      }
      assert.ok(request.headers.cookie === undefined, 'Do not forward frontend cookies upstream');
      assert.equal(request.headers['x-strapi-refresh-cookie'], undefined, 'Use native JSON tokens');
      const routes: Record<string, [string, AdminStage]> = {
        '/api/auth/local': ['POST', 'login'],
        '/api/auth/refresh': ['POST', 'refresh'],
        '/api/auth/logout': ['POST', 'logout'],
        '/api/auth/sessions': ['GET', 'sessions'],
        '/api/users/me': ['GET', 'role'],
        '/api/bookings': ['GET', 'bookings'],
        '/api/booking-histories': ['GET', 'booking-histories'],
        '/api/config': ['GET', 'config'],
        '/api/time-slots': ['GET', 'time-slots'],
        '/api/teams': [
          entry.method === 'POST' ? 'POST' : 'GET',
          entry.method === 'POST' ? 'team-write' : 'teams',
        ],
        '/api/booking-confirmations': ['POST', 'assignment'],
        '/api/booking-confirmations/preview-email': ['POST', 'preview'],
        '/api/booking-confirmations/send-emails': ['POST', 'send-emails'],
      };
      const teamDocumentId = /^\/api\/teams\/([^/]+)$/.exec(url.pathname)?.[1];
      const route = teamDocumentId
        ? ([entry.method === 'DELETE' ? 'DELETE' : 'PUT', 'team-write'] as const)
        : routes[url.pathname];
      assert.ok(route, `Unexpected route: ${url.pathname}`);
      const [method, stage] = route;
      assert.equal(entry.method, method);
      const query = Object.fromEntries(url.searchParams);
      assert.equal(url.searchParams.size, Object.keys(query).length, 'Duplicate query keys');
      if (stage === 'role') assert.deepEqual({ ...query }, { populate: 'role' });
      else if (stage === 'config') {
        const fields = ['max_time_slots', 'route_planning_deadline'];
        if (url.searchParams.has('fields[2]')) fields.push('final_deadline');
        if (url.searchParams.has('fields[3]'))
          fields.push('confirmation_email_subject_template', 'confirmation_email_body_template');
        if (url.searchParams.has('fields[5]')) fields.push('time_zone');
        if (url.searchParams.has('fields[6]')) fields.push('registration_start');
        assert.deepEqual(
          { ...query },
          Object.fromEntries(fields.map((field, index) => [`fields[${index}]`, field])),
        );
      } else if (stage === 'booking-histories') {
        const {
          'pagination[page]': page,
          'pagination[pageSize]': pageSize,
          'filters[booking][documentId][$eq]': bookingId,
          ...fieldsAndSort
        } = query;
        assert.match(page, /^[1-9]\d*$/);
        assert.match(pageSize, /^[1-9]\d*$/);
        if (bookingId !== undefined) assert.ok(bookingId);
        assert.deepEqual(fieldsAndSort, {
          'fields[0]': 'state',
          'fields[1]': 'timestamp',
          'fields[2]': 'change',
          'sort[0]': 'timestamp:asc',
          'sort[1]': 'id:asc',
        });
      } else if (stage === 'bookings' || stage === 'time-slots' || stage === 'teams') {
        const population = [
          'populate[contact_person]',
          'populate[location]',
          'populate[children]',
          'populate[time_slots]',
          'populate[confirmation][populate][assigned_time_slot]',
          'populate[confirmation][populate][assigned_team]',
        ];
        const allowed = new Set([
          ...(stage === 'bookings' ? [...population, 'filters[documentId][$eq]'] : []),
          'pagination[page]',
          'pagination[pageSize]',
          'sort',
        ]);
        for (const key of Object.keys(query))
          assert.ok(allowed.has(key), `Unexpected query: ${key}`);
        if (stage === 'bookings') {
          for (const field of ['contact_person', 'location', 'children', 'time_slots'])
            assert.equal(query[`populate[${field}]`], 'true');
          assert.equal(query['populate[confirmation][populate][assigned_time_slot]'], 'true');
          assert.equal(query['populate[confirmation][populate][assigned_team]'], 'true');
        }
        assert.equal(query.sort, 'documentId:asc');
        for (const key of ['pagination[page]', 'pagination[pageSize]'])
          if (query[key]) assert.match(query[key], /^[1-9]\d*$/);
      } else assert.deepEqual({ ...query }, {});

      const body = entry.body as Record<string, unknown>;
      let mailZoneError: string | undefined;
      if (method === 'POST' || method === 'PUT')
        assert.equal(request.headers['content-type'], 'application/json');
      else assert.equal(rawBody, '');
      let current: NativeSession | undefined;
      if (stage === 'login') {
        assert.equal(request.headers.authorization, undefined);
        assert.deepEqual(Object.keys(body).sort(), ['deviceId', 'identifier', 'password']);
        assert.equal(typeof body.deviceId, 'string');
        assert.ok(body.deviceId);
        assert.ok(
          !sessions.some((session) => session.deviceId === body.deviceId),
          'Reuse of login device group',
        );
      } else if (stage === 'refresh') {
        assert.equal(request.headers.authorization, undefined);
        assert.deepEqual(Object.keys(body), ['refreshToken']);
      } else {
        const access = accessTokens.find(
          (candidate) =>
            request.headers.authorization === `Bearer ${candidate.token}` && candidate.valid,
        );
        current = sessions.find((session) => session.id === access?.sessionId);
        if (!current) {
          entry.status = 401;
          respond(response, 401, {
            error: { status: 401, name: 'UnauthorizedError', message: 'Invalid credentials' },
          });
          return;
        }
        if (
          (stage === 'teams' || stage === 'team-write' || stage === 'booking-histories') &&
          current.role !== 'admin'
        ) {
          entry.status = 403;
          respond(response, 403, { error: { status: 403, message: 'Admin required' } });
          return;
        }
        if (stage === 'logout') {
          assert.deepEqual(Object.keys(body), ['deviceId']);
          assert.equal(
            body.deviceId,
            current.deviceId,
            'Logout must target only this verified login',
          );
        } else if (stage === 'assignment') {
          assert.deepEqual(Object.keys(body), ['data']);
          const data = body.data as Record<string, unknown>;
          assert.ok(data && typeof data === 'object' && !Array.isArray(data));
          const allowedFields = [
            'booking',
            'assigned_time_slot',
            'assigned_team',
            'allow_capacity_override',
            ...customizationFields,
          ];
          for (const field of Object.keys(data))
            assert.ok(allowedFields.includes(field), `Unexpected confirmation field: ${field}`);
          assert.equal(typeof data.booking, 'string');
          assert.ok(data.booking);
          if ('allow_capacity_override' in data)
            assert.equal(typeof data.allow_capacity_override, 'boolean');
          for (const field of ['assigned_time_slot', 'assigned_team'])
            if (field in data)
              assert.ok(
                data[field] === null ||
                  (typeof data[field] === 'string' && data[field].trim().length > 0),
              );
          for (const field of customizationFields)
            if (field in data) assertCustomizationField(field, data[field]);
        } else if (stage === 'preview' || stage === 'send-emails') {
          const ids = new Set(scenario.bookings.map((booking) => booking.documentId));
          assert.deepEqual(
            Object.keys(body).sort(),
            stage === 'preview'
              ? body.customization === undefined
                ? ['bookingId', 'timeZone']
                : ['bookingId', 'customization', 'timeZone']
              : ['bookingIds', 'customizations', 'timeZone'],
          );
          assert.equal(typeof body.timeZone, 'string');
          assert.ok(body.timeZone && !/^[+-]/.test(body.timeZone as string));
          new Intl.DateTimeFormat('de-DE', { timeZone: body.timeZone as string });
          if (body.timeZone !== scenario.config.time_zone) {
            mailZoneError =
              'Request timeZone differs from current Config.time_zone. Refresh configuration data and preview before sending.';
          }
          if (stage === 'preview' && mailZoneError) {
            entry.status = 400;
            respond(response, 400, { error: { message: mailZoneError } });
            return;
          }
          const customizations =
            stage === 'preview'
              ? body.customization === undefined
                ? {}
                : { [String(body.bookingId)]: body.customization }
              : body.customizations;
          assert.ok(customizations && typeof customizations === 'object');
          assert.ok(!Array.isArray(customizations));
          for (const [id, customization] of Object.entries(customizations)) {
            assert.ok(ids.has(id), 'Customization requires a booking document ID');
            assert.ok(customization && typeof customization === 'object');
            assert.ok(!Array.isArray(customization));
            for (const [field, value] of Object.entries(customization)) {
              assertCustomizationField(field, value);
            }
          }
          if (stage === 'preview') assert.ok(ids.has(body.bookingId as string));
          else {
            assert.ok(Array.isArray(body.bookingIds) && body.bookingIds.length > 0);
            assert.equal(new Set(body.bookingIds).size, body.bookingIds.length);
            for (const id of body.bookingIds) assert.ok(ids.has(id));
          }
        }
      }

      const failureIndex = scenario.failures.findIndex(
        (failure) =>
          failure.stage === stage &&
          (failure.page === undefined || failure.page === Number(query['pagination[page]'] ?? 1)),
      );
      const failure = scenario.failures[failureIndex];
      if (failure?.once) scenario.failures.splice(failureIndex, 1);
      if (failure && (failure.outcome === 'disconnect' || typeof failure.outcome === 'number')) {
        if (failure.outcome === 'disconnect') {
          entry.status = 0;
          request.socket.destroy();
        } else {
          entry.status = failure.outcome;
          respond(response, entry.status, {
            error: { status: entry.status, name: 'FixtureFailure', message: 'Request rejected' },
          });
        }
        return;
      }

      let result: unknown;
      entry.status = 200;
      if (stage === 'login') {
        const account = accounts.find(
          ({ credentials }) =>
            body.identifier === credentials.identifier && body.password === credentials.password,
        );
        if (!account) {
          entry.status = 400;
          result = {
            error: {
              status: 400,
              name: 'ValidationError',
              message: 'Invalid identifier or password',
            },
          };
        } else {
          const session: NativeSession = {
            id: `native-session-${nextSession++}`,
            userId: account.user.id,
            deviceId: body.deviceId as string,
            role: scenario.role,
            refreshToken: '',
            active: true,
            loginAt_s: Math.floor(Date.now() / 1000),
            refreshedAt_s: 0,
          };
          sessions.push(session);
          // Sanitized local-login users do not establish the populated custom role.
          result = {
            ...issueTokens(session),
            user: account.user,
          };
        }
      } else if (stage === 'refresh') {
        const previous = sessions.find(
          (session) => session.refreshToken === body.refreshToken && session.active,
        );
        if (!previous) {
          entry.status = 401;
          result = {
            error: { status: 401, name: 'UnauthorizedError', message: 'Invalid refresh token' },
          };
        } else {
          previous.active = false;
          const child = { ...previous, id: `native-session-${nextSession++}`, active: true };
          sessions.push(child);
          result = issueTokens(child);
        }
      } else if (stage === 'role') {
        result = {
          ...accounts.find((account) => account.user.id === current!.userId)!.user,
          role: { id: 3, type: current!.role, name: current!.role },
        };
      } else if (stage === 'sessions') {
        result = {
          data: sessions
            .filter((session) => session.active && session.userId === current!.userId)
            .map((session) => ({
              id: session.id,
              deviceId: session.deviceId,
              current: session.id === current!.id,
              loginAt: new Date(session.loginAt_s * 1000).toISOString(),
              lastActiveAt: new Date(session.refreshedAt_s * 1000).toISOString(),
            })),
        };
      } else if (stage === 'logout') {
        // Native logout swallows revocation errors and still returns { ok: true }.
        if (failure?.outcome !== 'unconfirmed')
          for (const session of sessions)
            if (session.userId === current!.userId && session.deviceId === current!.deviceId)
              session.active = false;
        result = { ok: true };
      } else if (stage === 'config') {
        result = {
          data: {
            id: scenario.config.id,
            documentId: scenario.config.documentId,
            ...Object.fromEntries(
              Object.values(query).map((field) => [
                field,
                scenario.config[field as keyof AdminScenario['config']],
              ]),
            ),
            // The real Config endpoint appends this independently of the field projection.
            external_frontend_url: scenario.config.external_frontend_url,
          },
          meta: {},
        };
      } else if (stage === 'preview') {
        assert.equal(current!.role, 'admin');
        result = structuredClone(scenario.previews[body.bookingId as string]);
        assert.ok(result, 'Missing canned canonical preview');
        if (holdNextPreview) {
          holdNextPreview = false;
          await new Promise<void>((resolve) => heldPreviews.push(resolve));
        }
      } else if (stage === 'send-emails') {
        if (current!.role !== 'admin') {
          entry.status = 403;
          respond(response, 403, { error: { status: 403, message: 'Admin required' } });
          return;
        }
        const customizations = body.customizations as Record<string, Record<string, string | null>>;
        const results: Record<string, AdminSendResult> = {};
        for (const id of body.bookingIds as string[]) {
          if (mailZoneError) {
            results[id] = { success: false, error: mailZoneError };
            continue;
          }
          const booking = scenario.bookings.find(({ documentId }) => documentId === id)!;
          const customization: Record<string, string | null> = {
            assigned_time_slot_overwrite:
              booking.confirmation?.assigned_time_slot_overwrite ?? null,
            additional_hint_text: booking.confirmation?.additional_hint_text ?? null,
          };
          if (
            Object.entries(customizations[id] ?? {}).some(
              ([field, value]) =>
                value !==
                (field === 'assigned_time_slot_overwrite'
                  ? customization[field]
                  : (customization[field] ?? '')),
            )
          ) {
            results[id] = {
              success: false,
              error: 'Customization differs from saved values. Save and preview again.',
            };
            continue;
          }
          // Canned outcomes preserve the legacy fixture's eligibility semantics, not backend validation.
          const outcome = scenario.sendResults[id] ?? { success: true };
          results[id] = outcome;
          if (outcome.success || outcome.deliveryUncertain) {
            deliveries.push({
              bookingId: id,
              timeZone: body.timeZone as string,
              customization,
              content: structuredClone(scenario.previews[id]),
            });
          }
          if (outcome.success) {
            booking.confirmation ??= {
              id: 1000 + booking.id,
              documentId: `confirmation-${id}`,
              assigned_time_slot: null,
              assigned_team: null,
              assigned_time_slot_overwrite: null,
              additional_hint_text: null,
              confirmation_sent: false,
            };
            booking.confirmation.confirmation_sent = true;
          }
        }
        // Unlike the existing disconnect control, these faults happen after dispatch and persistence.
        if (failure?.outcome === 'disconnect-after-dispatch') {
          entry.status = 0;
          request.socket.destroy();
          return;
        }
        result = {
          results:
            failure?.outcome === 'malformed-after-dispatch'
              ? { [(body.bookingIds as string[])[0]]: { success: 'invalid' } }
              : results,
        };
        if (holdNextSend) {
          holdNextSend = false;
          await new Promise<void>((resolve) => heldSends.push(resolve));
        }
      } else if (stage === 'team-write') {
        const data = body?.data as Record<string, unknown> | undefined;
        const expectedFields = method === 'POST' ? ['date', 'name'] : ['name'];
        const validData =
          body &&
          Object.keys(body).length === 1 &&
          data &&
          typeof data === 'object' &&
          !Array.isArray(data) &&
          Object.keys(data).sort().join(',') === expectedFields.join(',') &&
          typeof data.name === 'string' &&
          data.name.trim().length > 0 &&
          (method !== 'POST' || isCalendarDate(data.date));
        const teamIndex = scenario.teams.findIndex(
          ({ documentId }) => documentId === teamDocumentId,
        );
        const deadline_ms = Date.parse(scenario.config.route_planning_deadline);
        if (!(Date.now() > deadline_ms)) entry.status = 403;
        else if (method !== 'DELETE' && !validData) entry.status = 400;
        else if (method !== 'POST' && teamIndex === -1) entry.status = 404;
        else if (
          method === 'DELETE' &&
          scenario.bookings.some(
            ({ confirmation }) => confirmation?.assigned_team?.documentId === teamDocumentId,
          )
        )
          entry.status = 409;
        else {
          if (method === 'DELETE') {
            scenario.teams.splice(teamIndex, 1);
            entry.status = 204;
          } else {
            const team =
              method === 'POST'
                ? {
                    id: nextTeam,
                    documentId: `admin-team-${nextTeam++}`,
                    name: '',
                    date: data!.date as string,
                  }
                : scenario.teams[teamIndex];
            team.name = (data!.name as string).trim();
            if (method === 'POST') {
              scenario.teams.push(team);
              entry.status = 201;
            }
            result = { data: structuredClone(team), meta: {} };
          }
          // Like assignment holds, team holds expose persistence before browser acknowledgment.
          if (holdNextTeamWrite) {
            holdNextTeamWrite = false;
            await new Promise<void>((resolve) => heldTeamWrites.push(resolve));
          }
        }
        if (entry.status >= 400) {
          result = {
            error: {
              status: entry.status,
              name: 'TeamWriteRejected',
              message: 'Team write rejected',
            },
          };
        }
      } else if (stage === 'assignment') {
        const { allow_capacity_override: allowCapacityOverride, ...patch } =
          body.data as AdminConfirmationPatch & { allow_capacity_override?: boolean };
        const data = resolveAppointmentPatch(patch);
        const booking = scenario.bookings.find((entry) => entry.documentId === data.booking);
        const deadline_ms = Date.parse(scenario.config.route_planning_deadline);
        const previous = booking?.confirmation;
        const slotId =
          data.assigned_time_slot === undefined
            ? (previous?.assigned_time_slot?.documentId ?? null)
            : data.assigned_time_slot;
        const slot = scenario.timeSlots.find((entry) => entry.documentId === slotId);
        const slotChanged = (previous?.assigned_time_slot?.documentId ?? null) !== slotId;
        let teamId =
          data.assigned_team === undefined
            ? (previous?.assigned_team?.documentId ?? null)
            : data.assigned_team;
        const previousOverwrite = normalizeAppointmentTimestamp(
          previous?.assigned_time_slot_overwrite ?? null,
        );
        let overwrite =
          data.assigned_time_slot_overwrite === undefined
            ? previousOverwrite
            : normalizeAppointmentTimestamp(data.assigned_time_slot_overwrite);
        if (
          slot &&
          slotChanged &&
          data.assigned_time_slot_overwrite === undefined &&
          !previousOverwrite &&
          previous?.confirmation_sent
        ) {
          const appointment = normalizeAppointmentTimestamp(
            previous.assigned_time_slot?.start ?? null,
          );
          if (appointment !== normalizeAppointmentTimestamp(slot.start)) overwrite = appointment;
        }
        if (
          previous?.assigned_time_slot &&
          slotId === null &&
          overwrite === null &&
          data.assigned_team === undefined
        )
          teamId = null;
        const team = scenario.teams.find((entry) => entry.documentId === teamId);
        const directVisit = slotId === null && overwrite !== null;
        const wasDirectVisit = !previous?.assigned_time_slot && previousOverwrite !== null;
        const duration_ms = directVisit
          ? wasDirectVisit
            ? (previous?.assigned_visit_duration_ms ?? null)
            : medianSlotDuration_ms(scenario.timeSlots)
          : null;
        const hint = data.additional_hint_text ?? previous?.additional_hint_text ?? null;
        const changed =
          slotChanged ||
          overwrite !== previousOverwrite ||
          hint !== (previous?.additional_hint_text ?? null);
        const occupancy = scenario.bookings.filter(
          (entry) => entry.confirmation?.assigned_time_slot?.documentId === slotId,
        ).length;
        if (current!.role !== 'admin') entry.status = 403;
        else if (!(Date.now() > deadline_ms)) entry.status = 403;
        else if (!booking) entry.status = 404;
        else if (slotId !== null && !slot) entry.status = 404;
        else if (
          slot &&
          slotChanged &&
          (!Number.isInteger(slot.max_bookings) || slot.max_bookings < 1)
        )
          entry.status = 400;
        else if (slot && slotChanged && !allowCapacityOverride && occupancy >= slot.max_bookings)
          entry.status = 409;
        else if (teamId !== null && slotId === null && overwrite === null) entry.status = 400;
        else if (teamId !== null && !team) entry.status = 404;
        else {
          booking.confirmation = {
            id: previous?.id ?? 1000 + booking.id,
            documentId: previous?.documentId ?? `confirmation-${booking.documentId}`,
            assigned_time_slot: slot ?? null,
            assigned_team: team ?? null,
            confirmation_sent: changed ? false : (previous?.confirmation_sent ?? false),
            assigned_time_slot_overwrite: overwrite,
            ...(directVisit ? { assigned_visit_duration_ms: duration_ms } : {}),
            additional_hint_text: hint,
          };
          entry.status = 201;
          // Persist before holding the response: the browser must not acknowledge newer edits.
          result = {
            data: {
              documentId: booking.confirmation.documentId,
              assigned_time_slot: slot
                ? { documentId: slot.documentId, start: slot.start, end: slot.end }
                : null,
              assigned_team: team
                ? { documentId: team.documentId, name: team.name, date: team.date }
                : null,
              confirmation_sent: booking.confirmation.confirmation_sent,
              assigned_time_slot_overwrite: overwrite,
              assigned_visit_duration_ms: duration_ms,
              additional_hint_text: hint,
            },
            meta: {},
          };
        }
        if (entry.status !== 201) {
          result = {
            error: {
              status: entry.status,
              name: 'AssignmentRejected',
              message: 'Assignment rejected',
            },
          };
        } else if (holdNextAssignment) {
          holdNextAssignment = false;
          await new Promise<void>((resolve) => heldAssignments.push(resolve));
        }
      } else {
        const page = Number(query['pagination[page]'] ?? 1);
        const pageSize = Math.min(Number(query['pagination[pageSize]'] ?? 2), 2);
        const historyBookingId = query['filters[booking][documentId][$eq]'];
        const records =
          stage === 'bookings'
            ? scenario.bookings.filter(
                ({ documentId }) =>
                  query['filters[documentId][$eq]'] === undefined ||
                  documentId === query['filters[documentId][$eq]'],
              )
            : stage === 'booking-histories'
              ? scenario.bookingHistories
                  .filter(
                    ({ booking }) => historyBookingId === undefined || booking === historyBookingId,
                  )
                  .sort(
                    (left, right) =>
                      left.timestamp.localeCompare(right.timestamp) || left.id - right.id,
                  )
                  .map(({ id, documentId, timestamp, state }) => ({
                    id,
                    documentId,
                    timestamp,
                    state: JSON.stringify(state),
                    change: JSON.stringify(null),
                  }))
              : stage === 'teams'
                ? [...scenario.teams].sort((left, right) =>
                    left.documentId.localeCompare(right.documentId),
                  )
                : scenario.timeSlots;
        const data = structuredClone(records.slice((page - 1) * pageSize, page * pageSize));
        if (stage === 'bookings') {
          for (const booking of data as AdminScenario['bookings']) {
            const confirmation = booking.confirmation;
            if (confirmation?.assigned_team) {
              const teamId = confirmation.assigned_team.documentId;
              confirmation.assigned_team = structuredClone(
                scenario.teams.find((team) => team.documentId === teamId) ?? null,
              );
            }
          }
        }
        result = {
          data,
          meta: {
            pagination: {
              page,
              pageSize,
              pageCount: Math.ceil(records.length / pageSize),
              total: records.length,
            },
          },
        };
      }
      respond(response, entry.status, result);
    } catch (error) {
      violations.push(`${entry.method} ${request.url}: ${String(error)}`);
      entry.status = 400;
      respond(response, 400, { error: { name: 'HttpContractViolation', message: String(error) } });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    command,
    recordOutput: (output) => {
      serverOutput += output;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}
